import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/manrope';
import '@fontsource-variable/space-grotesk';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './globals.css';

export const metadata: Metadata = {
  title:'TunnelLab AI | Network workspace',
  description:'Discover. Analyse. Generate. Test. A mobile-first workspace for public DNS discovery, authorized checks, and Android tunnel settings.',
  applicationName:'TunnelLab AI',
};
export const viewport: Viewport = { width:'device-width',initialScale:1,themeColor:'#0b1019',colorScheme:'dark',viewportFit:'cover' };
export default function RootLayout({ children }:{ children:React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
