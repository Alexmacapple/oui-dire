// Entrée standard : une minute de PCM mono signé, 16 bits petit-boutiste à 48 kHz.
// Trames gRPC selon lib/emulator_controller.proto du SDK Android. Seul
// injectAudio est utilisé, sur le port local de l’émulateur d’essai.
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { connect } from 'node:http2'
import { setTimeout as wait } from 'node:timers/promises'

const minutes = Number(process.argv[2])
const sound = readFileSync(0)
const bytesPerMs = 96
const packetSize = 20 * bytesPerMs
if (!Number.isInteger(minutes) || minutes < 1 || minutes > 60 || sound.length !== 60000 * bytesPerMs) {
  throw new Error('Une minute de PCM attendue, à répéter de 1 à 60 fois.')
}

function varint(value) {
  return value < 128 ? [value] : [(value & 127) | 128, ...varint(value >>> 7)]
}

// AudioFormat : fréquence, mono, AUD_FMT_S16, MODE_REAL_TIME.
const format = [8, ...varint(48000), 16, 0, 24, 1, 32, 1]
const fields = Buffer.from([10, format.length, ...format, 26, ...varint(packetSize)])
const header = Buffer.alloc(5)
header.writeUInt32BE(fields.length + packetSize, 1)
const client = connect('http://127.0.0.1:18656')
try {
  const stream = client.request({
    ':method': 'POST',
    ':path': '/android.emulation.control.EmulatorController/injectAudio',
    'content-type': 'application/grpc',
    te: 'trailers',
  })
  let status
  const check = (headers) => { status = headers['grpc-status'] ?? status }
  stream.on('response', check)
  stream.on('trailers', check)
  stream.resume()
  const start = performance.now()
  for (let offset = 0; offset < minutes * sound.length; offset += packetSize) {
    const position = offset % sound.length
    await wait(Math.max(0, start + offset / bytesPerMs - performance.now()))
    if (stream.closed || stream.destroyed) throw new Error('Injection interrompue')
    const packet = Buffer.concat([header, fields, sound.subarray(position, position + packetSize)])
    if (!stream.write(packet)) await once(stream, 'drain')
  }
  const finished = once(stream, 'end')
  stream.end()
  await finished
  if (status !== '0') throw new Error(`Injection refusée (gRPC ${status})`)
} finally {
  client.destroy()
}
