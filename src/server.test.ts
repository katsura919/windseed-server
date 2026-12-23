import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { WebSocket } from 'ws'
import { VERSION } from './room.ts'
import { open } from './server.ts'

// The real server with real connections.
let server: Awaited<ReturnType<typeof open>>
before(async () => (server = await open(0, { pages: ['https://game.example'], beat: 150 })))
after(() => server.close())

class Guest {
  readonly socket: WebSocket
  readonly heard: unknown[][] = []
  readonly closed: Promise<number>
  constructor(name: string, { room = 'test', key = name, v = VERSION, origin = 'https://game.example', answers = true } = {}) {
    this.socket = new WebSocket(`ws://localhost:${server.port}/room/${room}?v=${v}&name=${name}&key=${key}`, { origin, autoPong: answers })
    this.socket.on('message', (data) => this.heard.push(JSON.parse(String(data))))
    this.socket.on('error', () => {})
    this.closed = new Promise((done) => this.socket.on('close', done))
  }
  say(...message: unknown[]): void {
    this.socket.send(JSON.stringify(message))
  }
  /** Waits until a message of this kind is there. */
  async hears(kind: string): Promise<unknown[]> {
    for (let i = 0; i < 200; i++) {
      const at = this.heard.findIndex((m) => m[0] === kind)
      if (at >= 0) return this.heard.splice(at, 1)[0]
      await new Promise((done) => setTimeout(done, 10))
    }
    throw new Error(`never heard "${kind}"`)
  }
}

describe('the server', () => {
  it('answers when it is asked how it is', async () => {
    const answer = await fetch(`http://localhost:${server.port}/`)
    assert.equal(answer.status, 200)
    assert.equal(answer.headers.get('access-control-allow-origin'), '*')
  })

  it('brings three friends together and no fourth', async () => {
    const ann = new Guest('Ann')
    assert.deepEqual(await ann.hears('welcome'), ['welcome', 1, []])
    const ben = new Guest('Ben')
    await ben.hears('welcome')
    const cleo = new Guest('Cleo')
    assert.deepEqual(await cleo.hears('welcome'), ['welcome', 3, [[1, 'Ann'], [2, 'Ben']]])
    const dan = new Guest('Dan')
    assert.deepEqual(await dan.hears('full'), ['full'])
    assert.equal(await dan.closed, 4003)

    ben.say('say', 'Hello 🌱')
    for (const friend of [ann, ben, cleo]) assert.deepEqual(await friend.hears('say'), ['say', 2, 'Hello 🌱'])
    ben.say('s', 12, 1.25, -4)
    assert.deepEqual(await cleo.hears('s'), ['s', 2, 12, 1.25, -4])
    ben.say('ping')
    await ben.hears('pong')

    ben.socket.close(1000)
    assert.deepEqual(await ann.hears('left'), ['left', 2])
    ann.socket.close()
    cleo.socket.close()
  })

  it('gives the place back when the line broke', async () => {
    const ann = new Guest('Ann', { room: 'lost' })
    const ben = new Guest('Ben', { room: 'lost' })
    await ann.hears('join')
    ben.socket.terminate()
    await ben.closed
    const again = new Guest('Ben', { room: 'lost' })
    assert.equal((await again.hears('welcome'))[1], 2)
    assert.deepEqual(await ann.hears('back'), ['back', 2, 'Ben'])
    ann.socket.close()
    again.socket.close()
  })

  it('hangs up when nobody answers any more', async () => {
    const silent = new Guest('Ann', { room: 'silent', answers: false })
    await silent.hears('welcome')
    const quiet = new Guest('Ben', { room: 'silent' })
    assert.equal(await silent.closed, 1006)
    assert.equal(quiet.socket.readyState, WebSocket.OPEN)
    quiet.socket.close()
  })

  it('lets in only the game, in the right version, and drops what is too big', async () => {
    assert.equal(await new Guest('Eve', { origin: 'https://other.example' }).closed, 1006)
    assert.equal(await new Guest('Eve', { room: 'NO!' }).closed, 1006)
    const old = new Guest('Eve', { v: VERSION - 1 })
    assert.deepEqual(await old.hears('old'), ['old'])
    const big = new Guest('Eve', { room: 'big', origin: 'http://localhost:5173' })
    await big.hears('welcome')
    big.say('say', 'x'.repeat(5000))
    assert.equal(await big.closed, 1009)
  })
})
