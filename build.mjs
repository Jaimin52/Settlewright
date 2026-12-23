import {build} from 'esbuild'
import {copyFile} from 'node:fs/promises'
for(const family of ['inter','manrope']){
  await copyFile('node_modules/@fontsource-variable/'+family+'/files/'+family+'-latin-wght-normal.woff2','public/'+family+'.woff2')
}
await build({entryPoints:['web/main.tsx'],bundle:true,minify:true,jsx:'automatic',outfile:'public/main.js',external:['/mark.svg'],target:'es2022',define:{'process.env.NODE_ENV':'"production"'},legalComments:'eof'})
