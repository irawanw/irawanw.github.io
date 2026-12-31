import{n as e,t}from"./packLoader-DjBt3tJK.js";var n=new Map;function r(r,i){let a=`${r}#${i}`,o=n.get(a);return o||(o=(async()=>e(r,await t(r),i))(),n.set(a,o)),o}export{r as loadFarPack};
