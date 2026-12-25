import {build} from 'esbuild'; import fs from 'fs';
const T=['chrome66','safari14'];
const js=(await build({entryPoints:['src/app.js'],bundle:true,format:'iife',target:T,supported:{destructuring:true},write:false,charset:'utf8',legalComments:'none'})).outputFiles[0].text;
const css=(await build({entryPoints:['src/style.css'],target:T,write:false,charset:'utf8'})).outputFiles[0].text;
const font=[500,800,900].map(w=>`@font-face{font-family:"M PLUS Rounded 1c";font-weight:${w};font-display:swap;src:url(data:font/woff2;base64,${fs.readFileSync(`node_modules/@fontsource/m-plus-rounded-1c/files/m-plus-rounded-1c-latin-${w}-normal.woff2`).toString('base64')}) format('woff2')}`).join('\n');
const h=fs.readFileSync('src/index.html','utf8').replace('/*CSS*/',()=>font+'\n'+css).replace('/*JS*/',()=>js.replace(/<\/script/g,'<\\/script'));
fs.mkdirSync('dist',{recursive:true}); fs.writeFileSync('dist/index.html',h); console.log(h.length);
