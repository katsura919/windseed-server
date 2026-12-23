import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Room, Rooms, type Line } from './room.ts'

/** A connection that writes down what it hears. */
class Ear implements Line {
  heard: unknown[][] = []
  closed: number | null = null
  send(text: string): void {
    assert.equal(this.closed, null, 'the line is closed already')
    this.heard.push(JSON.parse(text))
  }
  close(code: number): void {
    this.closed = code
  }
  /** What came since the last look. */
  news(): unknown[][] {
    return this.heard.splice(0)
  }
}

const enter = (room: Room, name: string, key = name, now = 0) => {
  const ear = new Ear()
  return { ear, seat: room.enter(ear, name, key, now)! }
}
const words = (text: string) => JSON.stringify(['say', text])

describe('a room', () => {
  it('has three places and tells the fourth that it is full', () => {
    const room = new Room()
    const ann = enter(room, 'Ann')
    const ben = enter(room, 'Ben')
    const cleo = enter(room, 'Cleo')
    assert.deepEqual(ann.ear.news(), [['welcome', 1, []], ['join', 2, 'Ben'], ['join', 3, 'Cleo']])
    assert.deepEqual(cleo.ear.news(), [['welcome', 3, [[1, 'Ann'], [2, 'Ben']]]])
    const dan = enter(room, 'Dan')
    assert.equal(dan.seat, null)
    assert.deepEqual([dan.ear.news(), dan.ear.closed], [[['full']], 4003])
    ben.seat.leave(true, 0)
    assert.deepEqual(ann.ear.news(), [['left', 2]])
    assert.deepEqual(enter(room, 'Dan').ear.news()[0], ['welcome', 2, [[1, 'Ann'], [3, 'Cleo']]])
  })

  it('passes movement on to the others, and words to everybody', () => {
    const room = new Room()
    const [ann, ben] = [enter(room, 'Ann'), enter(room, 'Ben')]
    ann.ear.news()
    ben.ear.news()
    ann.seat.hear('["s",1200,1.5,-3]', 0)
    ann.seat.hear(words('  look\n at   this '), 0)
    assert.deepEqual(ben.ear.news(), [['s', 1, 1200, 1.5, -3], ['say', 1, 'look at this']])
    assert.deepEqual(ann.ear.news(), [['say', 1, 'look at this']])
  })

  it('keeps the place of a broken line for 40 seconds', () => {
    const room = new Room()
    const [ann, ben] = [enter(room, 'Ann'), enter(room, 'Ben')]
    ben.seat.leave(false, 1000)
    ann.ear.news()
    assert.deepEqual(enter(room, 'Ben', 'Ben', 30_000).ear.news()[0], ['welcome', 2, [[1, 'Ann']]])
    assert.deepEqual(ann.ear.news(), [['back', 2, 'Ben']])
    room.sweep(100_000)
    assert.deepEqual(ann.ear.news(), [])
  })

  it('gives it away after that', () => {
    const room = new Room()
    const [ann, ben] = [enter(room, 'Ann'), enter(room, 'Ben')]
    ben.seat.leave(false, 1000)
    ann.ear.news()
    room.sweep(41_500)
    assert.deepEqual(ann.ear.news(), [['left', 2]])
  })

  it('follows a friend to another window, and the old line stays quiet', () => {
    const room = new Room()
    const [ann, first] = [enter(room, 'Ann'), enter(room, 'Ben')]
    const second = enter(room, 'Ben')
    assert.deepEqual([first.ear.news().at(-1), first.ear.closed], [['moved'], 4001])
    ann.ear.news()
    first.seat.leave(true, 0)
    first.seat.hear(words('ghost'), 0)
    assert.deepEqual(ann.ear.news(), [])
    second.seat.hear(words('here'), 0)
    assert.deepEqual(ann.ear.news(), [['say', 2, 'here']])
  })

  it('slows down whoever writes too fast', () => {
    const room = new Room()
    const ann = enter(room, 'Ann')
    ann.ear.news()
    for (let i = 0; i < 6; i++) ann.seat.hear(words(`${i}`), 0)
    assert.deepEqual(ann.ear.news().map((m) => m[0]), ['say', 'say', 'say', 'say', 'slow', 'slow'])
    ann.seat.hear(words('again'), 1100)
    assert.deepEqual(ann.ear.news(), [['say', 1, 'again']])
  })

  it('drops what makes no sense, and hangs up when it goes on', () => {
    const room = new Room()
    const [ann, ben] = [enter(room, 'Ann'), enter(room, 'Ben')]
    ben.ear.news()
    const bad = ['', '{', '7', 'null', '{"s":1}', '[]', '["s"]', '["s","1"]', '["s",null]', '["say",5]', '["left",2]', JSON.stringify(['s', ...Array(41).fill(1)])]
    for (const text of bad) ann.seat.hear(text, 0)
    ann.seat.hear(words('   '), 0)
    assert.deepEqual(ben.ear.news(), [])
    assert.equal(ann.ear.closed, null)
    for (let i = 0; i < 30; i++) ann.seat.hear('?', 10_000)
    assert.equal(ann.ear.closed, 1008)
  })

  it('keeps names and words short and plain', () => {
    const room = new Room()
    const ann = enter(room, `A\u202enn${'x'.repeat(40)}`)
    const none = enter(room, ' \n ', 'other')
    assert.deepEqual(ann.ear.news()[1], ['join', 2, 'Friend 2'])
    assert.deepEqual(none.ear.news()[0], ['welcome', 2, [[1, 'A nnxxxxxxxxxxxx']]])
    ann.seat.hear(words('🌱'.repeat(300)), 0)
    assert.equal([...String(ann.ear.news().at(-1)![2])].length, 200)
  })
})

describe('many rooms', () => {
  it('do not hear each other, and are gone when the last one leaves', () => {
    const rooms = new Rooms()
    const [a, b] = [new Ear(), new Ear()]
    const seat = rooms.enter('one', a, 'Ann', 'a', 0)!
    rooms.enter('two', b, 'Ben', 'b', 0)
    b.news()
    seat.hear(words('hello'), 0)
    assert.deepEqual(b.news(), [])
    seat.leave(true, 0)
    rooms.sweep(0)
    const again = new Ear()
    rooms.enter('one', again, 'Cleo', 'c', 0)
    assert.deepEqual(again.news(), [['welcome', 1, []]])
  })
})
