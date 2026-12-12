import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export function createReporter(source,{port=4397,home=join(homedir(),'.carton-bot')}={}) {
  const token=readFileSync(join(home,'ingest.token'),'utf8').trim()
  async function report(fields) {
    const event={eventId:randomUUID(),...fields,v:1,source}
    const body=JSON.stringify(event)
    for (let attempt=0;attempt<2;attempt++) {
      let response
      try {
        response=await fetch('http://127.0.0.1:'+port+'/v1/events',{
          method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
          redirect:'error',signal:AbortSignal.timeout(2500),body
        })
      } catch {
        if (!attempt) continue
        throw Error('MONITOR_UNAVAILABLE')
      }
      const result=await response.json()
      if (!response.ok) throw Error(result.code)
      return result
    }
  }
  return {
    report,
    poll:(count,durationMs)=>report({kind:'poll',count,level:'info',code:'POLL_OK',durationMs}),
    step:(traceId,seq,op,status,code,durationMs)=>report({kind:'step',traceId,seq,op,status,code,durationMs}),
    log:(level,code,fields={})=>report({...fields,kind:'log',level,code})
  }
}
