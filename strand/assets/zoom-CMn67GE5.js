var e={baseFovDeg:70,key:`KeyQ`,fovDeg:15,timeS:.25};function t(t,n,r){let i=n?e.fovDeg/70:1,a=1-Math.exp(-Math.max(0,r)/e.timeS);return t+(i-t)*a}export{t as n,e as t};
