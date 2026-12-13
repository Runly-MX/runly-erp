import {useLayoutEffect,useRef} from 'react';
import {SegmentedControl} from '@runly/ui';

// Keep the selected section visible on entry, identity/section change and resize.
// Scrolling the strip by hand does not trigger a reset or steal focus.
export function AiSectionNavigation({value,identityKey,options,onChange}) {
  const root=useRef(null);
  useLayoutEffect(()=>{
    const host=root.current;
    if(!host)return undefined;
    const reveal=()=>{
      const track=host.querySelector('[role="radiogroup"]');
      const selected=track?.querySelector('[aria-checked="true"]');
      if(!selected)return;
      const box=track.getBoundingClientRect(),item=selected.getBoundingClientRect();
      const left=box.left+track.clientLeft+4,right=box.left+track.clientWidth-4;
      if(item.left<left)track.scrollLeft+=item.left-left;
      else if(item.right>right)track.scrollLeft+=item.right-right;
    };
    reveal();
    let width=host.clientWidth;
    const observer=new ResizeObserver(()=>{
      if(host.clientWidth===width)return;
      width=host.clientWidth;reveal();
    });
    observer.observe(host);
    let live=true;
    document.fonts?.ready.then(()=>{if(live)reveal();});
    return ()=>{live=false;observer.disconnect();};
  },[value,identityKey,options.length]);
  return <div ref={root}><SegmentedControl layout="scroll" size="lg" ariaLabel="Sección" value={value} onChange={onChange} variant="subtle" options={options}/></div>;
}
