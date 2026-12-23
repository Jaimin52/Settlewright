import {writeFileSync,existsSync,readFileSync,appendFileSync} from 'node:fs'
import {randomBytes} from 'node:crypto'
const generate=()=>randomBytes(32).toString('hex')
if(!existsSync('.env')){
  writeFileSync('.env','PG_ROOT_PASSWORD='+generate()+'\nRF_APP_PASSWORD='+generate()+'\n',{flag:'wx',mode:0o600})
  console.log('Created database credentials in .env. Keep it private and retain it with your data.')
}else console.log('Using existing .env file.')
if(!/^\s*RF_AUTH_SECRET\s*=/m.test(readFileSync('.env','utf8'))){
  appendFileSync('.env','\nRF_AUTH_SECRET='+generate()+'\n')
  console.log('Added a local session and email secret. Existing database credentials were preserved.')
}
if(!/^\s*RF_METRICS_TOKEN\s*=/m.test(readFileSync('.env','utf8'))){
  appendFileSync('.env','\nRF_METRICS_TOKEN='+generate()+'\n')
  console.log('Added a local monitoring token.')
}
