import net from 'node:net';
import tls from 'node:tls';
import https from 'node:https';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { CHECKS, type CheckKind, type CheckResult, type HostInput, type HostReport } from '../model';
import { authority, publicIp } from '../validation';
import { codeOf, resolveEndpoint } from './dns';
import { PROOF_PATH, sameText, validChallenge } from './security';

const PROBE_MS = 3200;
const MAX_HEADERS = 8192;
const HTTP_PORTS = [80,443,8080,8443,3128];
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export type Dial = { hostname:string; address:string; port:number; encrypted:boolean; path:string };
function errWith(code:string) { return Object.assign(new Error(code),{ code }); }
const latency = (since:number) => Math.max(0, Math.round(performance.now()-since));
function wireOptions(target:Dial) {
  return { host:target.address, port:target.port, family:net.isIP(target.address), autoSelectFamily:false as const };
}
function tcpSocket(target:Dial) { return net.connect(wireOptions(target)); }
function tlsSocket(target:Dial, protocols = ['http/1.1']) {
  return tls.connect({ ...wireOptions(target), servername:target.hostname, minVersion:'TLSv1.2', rejectUnauthorized:true, ALPNProtocols:protocols });
}
const safeCertText = (text:unknown) => typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f-\u009f]/g,'').slice(0,160) : '';
function certInfo(sock:tls.TLSSocket):Record<string,string> {
  const cert = sock.getPeerCertificate();
  return {
    Protocol:sock.getProtocol() || 'TLS', Subject:safeCertText(cert.subject?.CN) || 'See certificate SANs',
    Issuer:safeCertText(cert.issuer?.CN) || safeCertText(cert.issuer?.O) || 'Not reported',
    'Valid until':safeCertText(cert.valid_to),
  };
}
const TLS_ERRORS:Record<string,string> = {
  CERT_HAS_EXPIRED:'The certificate has expired.', CERT_NOT_YET_VALID:'The certificate is not valid yet.',
  ERR_TLS_CERT_ALTNAME_INVALID:'The certificate does not match the hostname (SNI).',
  DEPTH_ZERO_SELF_SIGNED_CERT:'The server presented a self-signed certificate.', SELF_SIGNED_CERT_IN_CHAIN:'The chain includes a self-signed certificate that is not trusted.',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE:'The presented certificate chain is incomplete or untrusted.', UNABLE_TO_GET_ISSUER_CERT_LOCALLY:'The certificate issuer is not trusted by this server.',
  CERT_SIGNATURE_FAILURE:'A certificate signature could not be validated.', CERT_REVOKED:'The certificate was rejected as revoked.',
  ERR_SSL_WRONG_VERSION_NUMBER:'The port did not negotiate TLS. It may be a plaintext service.', ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION:'The service did not agree to a supported TLS version.',
  EPROTO:'The service did not complete a valid TLS handshake.',
};
function failure(type:CheckKind, error:unknown, since:number):CheckResult {
  const code = codeOf(error) || 'NETWORK_ERROR', ms = latency(since);
  if (['ETIMEDOUT','ETIMEOUT'].includes(code)) return { type,status:'timed-out',detail:'The request did not finish before the server deadline.',ms,code };
  if (TLS_ERRORS[code]) return { type,status:'unavailable',detail:TLS_ERRORS[code],ms,code };
  if (['BAD_HTTP','HEADERS_TOO_LARGE'].includes(code)) return { type,status:'unsupported',detail:code === 'BAD_HTTP' ? 'No valid HTTP/1.x response headers were received.' : 'HTTP response headers exceed the size limit.',ms,code };
  const details:Record<string,string> = {
    ECONNREFUSED:'The server refused the connection on this port.', ECONNRESET:'The server closed the connection early.',
    EHOSTUNREACH:'The address was unreachable from the checker.', ENETUNREACH:'The checker could not route to this address.',
    CLOSED:'The connection closed before a response was complete.', EPIPE:'The endpoint closed the connection while receiving the request.',
  };
  return { type,status:'unavailable',detail:details[code] || 'No usable response from this endpoint.',ms,code:/^[A-Z0-9_]{1,70}$/.test(code)?code:'NETWORK_ERROR' };
}

export function socketProbe(target:Dial, type:'tcp'|'tls'):Promise<CheckResult> {
  const since = performance.now();
  return new Promise(resolve=>{
    const socket = type === 'tcp' ? tcpSocket(target) : tlsSocket(target,['h2','http/1.1']);
    let settled = false;
    const finish = (result:CheckResult) => {
      if (settled) return; settled = true;
      clearTimeout(timer); socket.destroy(); resolve(result);
    };
    const timer = setTimeout(()=>finish(failure(type,errWith('ETIMEDOUT'),since)),PROBE_MS);
    socket.on('error',e=>finish(failure(type,e,since)));
    socket.once('close',()=>finish(failure(type,errWith('CLOSED'),since)));
    socket.once(type === 'tls' ? 'secureConnect' : 'connect',()=>finish(type === 'tls'
      ? { type,status:'available',detail:'TLS handshake completed and the certificate passed trust and hostname checks.',ms:latency(since),meta:certInfo(socket as tls.TLSSocket) }
      : { type,status:'available',detail:`Accepted a TCP connection on port ${target.port}. This does not confirm proxy support.`,ms:latency(since) }));
  });
}

type Head = { status:number; headers: Map<string,string> };
export function parseHead(text:string):Head {
  const [first,...lines] = text.split('\r\n');
  const m = /^HTTP\/1\.[01] ([1-5][0-9]{2})(?:[ \t][\t -~]*)?$/.exec(first);
  if (!m || lines.length > 80) throw errWith('BAD_HTTP');
  const headers = new Map<string,string>();
  for (const line of lines) {
    const field = /^([!#$%&'*+.^_`|~A-Za-z0-9-]+):[ \t]*([\t -~\x80-\xFF]*)$/.exec(line);
    if (!field) throw errWith('BAD_HTTP');
    const key = field[1].toLowerCase(), val = field[2].trim();
    headers.set(key,headers.has(key)?`${headers.get(key)},${val}`:val);
  }
  return { status:Number(m[1]),headers };
}

function exchange(target:Dial, request:string):Promise<Head> {
  return new Promise((resolve,reject)=>{
    const socket = target.encrypted ? tlsSocket(target) : tcpSocket(target);
    let settled = false, buffered = Buffer.alloc(0), interim = 0;
    const finish = (error?:unknown, value?:Head) => {
      if (settled) return; settled = true;
      clearTimeout(timer); socket.destroy();
      if (error) reject(error); else resolve(value!);
    };
    const timer = setTimeout(()=>finish(errWith('ETIMEDOUT')),PROBE_MS);
    socket.once(target.encrypted ? 'secureConnect' : 'connect',()=>socket.write(request));
    socket.on('error',e=>finish(e));
    socket.once('close',()=>finish(errWith('CLOSED')));
    socket.on('data',(data:Buffer)=>{
      if (settled) return;
      const remainingCapacity = Math.max(0,MAX_HEADERS-buffered.length);
      buffered = Buffer.concat([buffered,data.subarray(0,remainingCapacity)]);
      let end = -1;
      while ((end = buffered.indexOf('\r\n\r\n')) >= 0) {
        let head:Head;
        try { head = parseHead(buffered.subarray(0,end).toString('latin1')); } catch (e) { return finish(e); }
        if (head.status < 200 && head.status !== 101) {
          if (++interim > 2) return finish(errWith('BAD_HTTP'));
          buffered = buffered.subarray(end+4); continue;
        }
        return finish(undefined,head);
      }
      if (data.length > remainingCapacity || buffered.length >= MAX_HEADERS) return finish(errWith('HEADERS_TOO_LARGE'));
    });
  });
}

export async function httpProbe(target:Dial,type:'http'|'websocket'|'connect',connectTarget?:string):Promise<CheckResult> {
  const since = performance.now();
  try {
    const byHost = authority(target.hostname,target.port);
    let request:string, key = '';
    if (type === 'websocket') {
      key = randomBytes(16).toString('base64');
      request = `GET ${target.path} HTTP/1.1\r\nHost: ${byHost}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\nUser-Agent: TunnelLab-AI/1.0\r\n\r\n`;
    } else if (type === 'connect') {
      if (!connectTarget || connectTarget !== authority(target.address,443)) return { type, status:'not-tested', detail:'No authorized self-target was selected.' };
      request = `CONNECT ${connectTarget} HTTP/1.1\r\nHost: ${connectTarget}\r\nUser-Agent: TunnelLab-AI/1.0\r\n\r\n`;
    } else {
      request = `GET ${target.path} HTTP/1.1\r\nHost: ${byHost}\r\nConnection: close\r\nUser-Agent: TunnelLab-AI/1.0\r\nAccept: */*\r\n\r\n`;
    }
    const head = await exchange(target,request);
    const httpStatus = head.status, base = { type,httpStatus,ms:latency(since) };
    if (httpStatus === 401 || httpStatus === 407) return { ...base,status:'auth-required',detail:`HTTP ${httpStatus}. The ${httpStatus === 407 ? 'proxy' : 'endpoint'} requests authentication. No credentials were sent.` };
    if (type === 'connect') {
      if (httpStatus >= 200 && httpStatus < 300) return { ...base,status:'available',detail:`HTTP ${httpStatus}. The proxy accepted CONNECT to ${connectTarget}. No traffic was sent through the tunnel.`,meta:{ 'Destination':connectTarget! } };
      return { ...base,status:httpStatus >= 500 && httpStatus !== 501 ? 'unavailable' : 'unsupported', detail:`HTTP ${httpStatus}. CONNECT was not accepted for the authorized self-target.` };
    }
    if (type === 'websocket') {
      const expected = createHash('sha1').update(key+WS_GUID).digest('base64');
      const accepted = httpStatus === 101 && head.headers.get('upgrade')?.toLowerCase() === 'websocket' && head.headers.get('connection')?.toLowerCase().split(',').map(x=>x.trim()).includes('upgrade') && head.headers.get('sec-websocket-accept') === expected;
      return accepted ? { ...base,status:'available',detail:`Valid HTTP 101 upgrade and handshake key on ${target.path}. No WebSocket messages were sent.` }
        : { ...base,status:httpStatus >= 500 && httpStatus !== 501 ? 'unavailable' : 'unsupported',detail:`HTTP ${httpStatus}. The endpoint did not complete a valid WebSocket handshake on this path.` };
    }
    if (httpStatus === 101) return { ...base,status:'unsupported',detail:'The endpoint returned an unexpected protocol switch to an ordinary GET.' };
    return { ...base,status:httpStatus >= 400 ? 'unavailable' : 'available', detail:`HTTP ${httpStatus} on ${target.path}. ${httpStatus >= 400 ? 'The server answered with an HTTP error.' : httpStatus >= 300 ? 'The server answered with a redirect; it was not followed.' : 'The server answered a standard GET.'}` };
  } catch (e) { return failure(type,e,since); }
}

// The authorization fetch is always HTTPS on 443, one fixed path, with TLS validation. It uses
// the same vetted address as every subsequent socket. No redirects, query parameters or user headers.
export function endpointProof(hostname:string, address:string, value:string):Promise<boolean> {
  return new Promise(resolve=>{
    let done = false;
    function finish(result:boolean) { if (done) return; done=true; clearTimeout(timer); req.destroy(); resolve(result); }
    const req = https.request({ hostname:address, port:443, path:PROOF_PATH, method:'GET', servername:hostname, rejectUnauthorized:true,
      minVersion:'TLSv1.2', family:net.isIP(address), agent:false, maxHeaderSize:MAX_HEADERS, headers:{ Host:hostname, Accept:'text/plain', 'Accept-Encoding':'identity', 'User-Agent':'TunnelLab-AI/1.0' } },res=>{
      if (res.statusCode !== 200 || !/^text\/plain(?:\s*;|$)/i.test(res.headers['content-type'] || '') || Number(res.headers['content-length']) > 1024)
        return finish(false);
      const parts:Buffer[] = []; let size = 0;
      res.on('data',(part:Buffer)=>{ size+=part.length; if (size>1024) finish(false); else parts.push(part); });
      res.on('end',()=>finish(sameText(Buffer.concat(parts).toString('utf8').trim(),value)));
      res.on('error',()=>finish(false));
      res.on('aborted',()=>finish(false));
    });
    const timer = setTimeout(()=>finish(false),PROBE_MS);
    req.on('error',()=>finish(false)); req.end();
  });
}

export async function checkHost(input:HostInput):Promise<HostReport> {
  const { hostname, port, transport, path, connect, websocket } = input;
  const scope = { hostname,port,transport,path,connect,websocket };
  const base:HostReport = { ...scope,id:randomUUID(),at:new Date().toISOString(),addresses:[],authorization:input.mode==='active'?'not-verified':'dns-only',checks:[] };
  const skip = (type:CheckKind,detail:string):CheckResult => ({ type,status:'not-tested',detail });
  const fill = (reason:string) => CHECKS.slice(1).forEach(x=>base.checks.push(skip(x.id,reason)));
  const start = performance.now();
  const resolved = await resolveEndpoint(hostname);
  const dnsTime = latency(start);
  if (!resolved.pinned) {
    base.checks.push({ type:'dns',ms:dnsTime,status:resolved.timeout?'timed-out':'unavailable',code:resolved.blocked?'ADDRESS_RESTRICTED':resolved.timeout?'DNS_TIMEOUT':resolved.failure?'DNS_FAILURE':'NO_PUBLIC_RECORD',
      detail:resolved.blocked?'The DNS response contains restricted addresses or exceeds the answer limit. No connection was made.' : resolved.timeout?'The public DNS resolver timed out.':resolved.failure?'The public DNS resolver could not complete both address queries.':'No public A or AAAA record was found.' });
    fill('Skipped because no vetted public address was available.');
    return base;
  }
  base.addresses = resolved.addresses;
  base.checks.push({ type:'dns',status:'available',ms:dnsTime,detail:`Resolved ${resolved.addresses.length} public ${resolved.addresses.length === 1 ? 'address' : 'addresses'}.`,meta:{ Resolver:'Public A / AAAA' } });
  if (input.mode === 'dns') { fill('DNS-only mode. Verify an endpoint to run active tests.'); return base; }
  if (!HTTP_PORTS.includes(port) || !validChallenge(input.proof || '',scope)) {
    base.notice = 'The authorization token is expired or does not match this exact test scope. Generate a new token.';
    fill('Skipped because authorization was not verified.'); return base;
  }
  const address = publicIp(resolved.pinned);
  if (!await endpointProof(hostname,address,input.proof!)) {
    base.notice = 'Authorization not verified. Serve the exact token as text/plain at the HTTPS verification URL, with no redirect. This must work on the resolved public address.';
    fill('Skipped because authorization was not verified.'); return base;
  }
  base.authorization = 'verified'; base.pinned = address;
  const target:Dial = { hostname,address,port,path,encrypted:transport==='https' };
  const tcp = await socketProbe(target,'tcp');
  if (tcp.status !== 'available') {
    base.checks.push(tcp,...CHECKS.slice(2).map(x=>skip(x.id,'Skipped because TCP did not connect.'))); return base;
  }
  const tlsResult = target.encrypted ? await socketProbe(target,'tls') : skip('tls','Plain HTTP was selected. No TLS handshake was attempted.');
  if (target.encrypted && tlsResult.status !== 'available') {
    base.checks.push(tcp,skip('http','Skipped because TLS validation failed.'),tlsResult,skip('connect','Skipped because TLS validation failed.'),skip('websocket','Skipped because TLS validation failed.'));
    return base;
  }
  const selfTarget = authority(address,443);
  const [http,proxy,ws] = await Promise.all([
    httpProbe(target,'http'),
    connect ? httpProbe(target,'connect',selfTarget) : skip('connect','Not selected. Requires explicit permission for this proxy method.'),
    websocket ? httpProbe(target,'websocket') : skip('websocket','Not selected. Requires explicit permission for this path.'),
  ]);
  if (connect) base.connectTarget = selfTarget;
  base.checks.push(tcp,http,tlsResult,proxy,ws);
  return base;
}
