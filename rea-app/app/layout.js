import './styles.css';
import {WindowDraftProvider} from './WindowDrafts';
export const metadata = { title: 'MadBI' };

// Apply a saved light/dark choice before first paint; without one, the CSS
// follows the system setting.
const theme = `try{var t=localStorage.getItem('madbi-theme');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`;

export default function Layout({ children }) {
  return <html lang="ko" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{__html:theme}}/></head>
    <body><WindowDraftProvider>{children}</WindowDraftProvider></body>
  </html>;
}
