'use client';

import {useEffect, useState} from 'react';

// The native host supplies a small PNG from the verified Codex bundle at document start.
export default function ProviderMark({id}) {
  const [image,setImage] = useState(null);
  useEffect(()=>{
    if (id !== 'codex') return;
    const mark = window.__madbiCodexProductMark;
    if (typeof mark === 'string' && mark.length <= 65536 &&
        /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(mark)) {
      setImage(mark);
    }
  },[id]);
  if (id !== 'codex' || !image) return null;
  return <img alt="" src={image} width="16" height="16" onError={()=>setImage(null)}
    style={{backgroundColor:'#fff',borderRadius:3,marginInlineEnd:4,verticalAlign:'middle'}}/>;
}
