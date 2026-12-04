import { expect } from 'vitest';
import { CoreStore } from '../../dist/storage.js';
class Area {
  data={};fail=false;
  async get(k){return structuredClone(k===null?this.data:{[k]:this.data[k]});}
  async set(v){if(this.fail){this.fail=false;throw Error('Crash at checkpoint');}Object.assign(this.data,structuredClone(v));}
  async getBytesInUse(){return JSON.stringify(this.data).length;}
}
export function mock() {
  const area=new Area(),store=new CoreStore(area);
  let tree=[{id:'0',title:'',children:[{id:'bar',title:'Bar',folderType:'bookmarks-bar',children:[{id:'b-real-1',title:'AI',url:'https://a.example/?v=1',dateAdded:1},{id:'existing',title:'Keep',children:[]},{id:'b-real-2',title:'Games',url:'https://b.example/',dateAdded:2}]}]}];
  let count=0;const removed=[];let crash=false;
  const normalize=()=>{const walk=(nodes,p)=>nodes.forEach((n,i)=>{if(p){n.parentId=p;n.index=i;}if(n.children)walk(n.children,n.id);});walk(tree);};normalize();
  const nodes=()=>{const out=[];const walk=ns=>ns.forEach(n=>{out.push(n);if(n.children)walk(n.children);});walk(tree);return out;};
  const api={getTree:async()=>structuredClone(tree),create:async d=>{const n={id:'new-'+(++count),title:d.title,parentId:d.parentId,children:[],dateAdded:Date.now()};nodes().find(n=>n.id===d.parentId).children.push(n);normalize();if(crash){crash=false;area.fail=true;}return structuredClone(n);},move:async(id,d)=>{const n=nodes().find(n=>n.id===id);const from=nodes().find(x=>x.id===n.parentId),to=nodes().find(x=>x.id===d.parentId);from.children.splice(from.children.indexOf(n),1);to.children.splice(d.index??to.children.length,0,n);normalize();return structuredClone(n);},remove:async id=>{const n=nodes().find(n=>n.id===id);expect(n.children).toHaveLength(0);const parent=nodes().find(x=>x.id===n.parentId);parent.children.splice(parent.children.indexOf(n),1);removed.push(id);normalize();}};
  return {api,store,area,removed,nodes,normalize,crashCreate:()=>{crash=true;},get creates(){return count;}};
}
