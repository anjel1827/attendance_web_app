import type { Metadata } from 'next';
import './style.css';
export const metadata: Metadata = {title:'Live Trace — Attendance',description:'School attendance and student management'};
export default function Layout({children}:{children:React.ReactNode}) {
  return <html lang="en"><body>{children}</body></html>;
}
