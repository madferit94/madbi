'use client';

import { useEffect, useRef } from 'react';

export default function FocusSourceCell({ kind, number, children }) {
  const container = useRef(null);
  useEffect(() => {
    // Notebook editors load asynchronously. Match their saved notebook number,
    // never the preview position or user-authored content.
    const locate = () => {
      const book = container.current.querySelector('.notebook');
      if (!book) return false;
      let target;
      if (kind === 'text') {
        const label = Array.from(book.querySelectorAll('.text-cell > label')).find(
          label => Array.from(label.childNodes)
              .filter(node => node.nodeType === Node.TEXT_NODE)
              .map(node => node.textContent).join('') === '텍스트 셀 ' + number
        );
        target = label?.querySelector('textarea');
      } else {
        const prefix = (kind === 'chart' ? '차트 셀 ' : '조합표 셀 ') + number + ' · ';
        target = Array.from(book.querySelectorAll(':scope > section h3, :scope > section figcaption'))
          .find(heading => heading.textContent.startsWith(prefix));
        if (target) target.tabIndex = -1;
      }
      if (!target) return false;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'center' });
      return true;
    };
    if (locate()) return;
    const observer = new MutationObserver(() => { if (locate()) observer.disconnect(); });
    observer.observe(container.current, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [kind, number]);
  return <div ref={container}>{children}</div>;
}
