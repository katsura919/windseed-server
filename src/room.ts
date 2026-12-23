/** The most friends in one room. */
export const MOST = 3
/** Goes up with every change that an older game would not understand. The game sends its own number when it connects. */
export const VERSION = 1

const MOST_ROOMS = 100
/** Milliseconds a place waits for somebody whose line broke. */
const WAITS = 40_000
const LONGEST_NAME = 16
const LONGEST_TEXT = 200
/** Numbers in one update of a seed. The room does not look at what they mean, so the game can change them alone. */
const MOST_NUMBERS = 40
/** After so many messages that make no sense the room hangs up. */
const PATIENCE = 30

/** What a room needs from a connection. */
export interface Line {
  send(text: string): void
  close(code: number, reason: string): void
}

/** What somebody with a place in a room can do. */
export interface Seat {
  hear(text: string, now: number): void
  /** `goodbye` is false when the line broke. Then the place waits a while. */
  leave(goodbye: boolean, now: number): void
}

interface Friend {
  readonly id: number
  /** Only the window of the friend knows it. With it the friend gets the same place back. */
  readonly key: string
  name: string
  /** Null while the line is broken. */
  line: Line | null
  /** When it broke. */
  lost: number
  nonsense: number
  readonly all: Tap
  readonly words: Tap
}

/** Lets some through at once, and after that only so many a second. */
class Tap {
  private readonly most: number
  private readonly perSecond: number
  private left: number
  private last = 0

  constructor(most: number, perSecond: number) {
    this.most = this.left = most
    this.perSecond = perSecond
  }

  open(now: number): boolean {
    this.left = Math.min(this.most, this.left + ((now - this.last) / 1000) * this.perSecond)
    this.last = now
    if (this.left < 1) return false
    this.left--
    return true
  }
}

/** Up to three friends. It gives out the places and passes on what they say. Nothing is written down. */
export class Room {
  private readonly friends: Friend[] = []

  get empty(): boolean {
    return this.friends.length === 0
  }

  enter(line: Line, name: string, key: string, now: number): Seat | null {
    this.sweep(now)
    const old = this.friends.find((f) => f.key === key)
    if (!old && this.friends.length >= MOST) return refuse(line, 4003, 'full')
    if (old?.line) refuse(old.line, 4001, 'moved')

    const free = Array.from({ length: MOST }, (_, i) => i + 1).find((id) => this.friends.every((f) => f.id !== id))
    const me: Friend = old ?? { id: free!, key, name: '', line: null, lost: 0, nonsense: 0, all: new Tap(80, 40), words: new Tap(4, 1) }
    me.name = tidy(name, LONGEST_NAME) || `Friend ${me.id}`
    me.line = line
    say(line, ['welcome', me.id, this.friends.filter((f) => f !== me).map((f) => [f.id, f.name])])
    if (!old) this.friends.push(me)
    this.tell([old ? 'back' : 'join', me.id, me.name], me)

    // A line that was replaced by a newer one has nothing to say any more.
    return {
      hear: (text, now) => void (me.line === line && this.hear(me, line, text, now)),
      leave: (goodbye, now) => void (me.line === line && this.leave(me, goodbye, now)),
    }
  }

  /** Frees the places of those whose line broke too long ago. */
  sweep(now: number): void {
    for (const f of [...this.friends]) if (!f.line && now - f.lost > WAITS) this.remove(f)
  }

  private hear(me: Friend, line: Line, text: string, now: number): void {
    if (!me.all.open(now)) return
    const [kind, ...rest] = read(text)
    if (kind === 's' && rest.length > 0 && rest.length <= MOST_NUMBERS && rest.every(Number.isFinite)) this.tell(['s', me.id, ...rest], me)
    else if (kind === 'say' && typeof rest[0] === 'string') {
      const words = tidy(rest[0], LONGEST_TEXT)
      if (!words) return
      // The one who wrote it gets it back too, so everybody reads the same in the same order.
      if (me.words.open(now)) this.tell(['say', me.id, words])
      else say(line, ['slow'])
    } else if (kind === 'ping') say(line, ['pong'])
    else if (++me.nonsense > PATIENCE) line.close(1008, 'nonsense')
  }

  private leave(me: Friend, goodbye: boolean, now: number): void {
    me.line = null
    me.lost = now
    if (goodbye) this.remove(me)
  }

  private remove(friend: Friend): void {
    this.friends.splice(this.friends.indexOf(friend), 1)
    this.tell(['left', friend.id])
  }

  private tell(message: unknown[], except?: Friend): void {
    const text = JSON.stringify(message)
    for (const f of this.friends) if (f !== except) f.line?.send(text)
  }
}

/** All rooms. One is there as long as somebody has a place in it. */
export class Rooms {
  private readonly rooms = new Map<string, Room>()

  enter(code: string, line: Line, name: string, key: string, now: number): Seat | null {
    let room = this.rooms.get(code)
    if (!room) {
      if (this.rooms.size >= MOST_ROOMS) return refuse(line, 4003, 'full')
      room = new Room()
      this.rooms.set(code, room)
    }
    return room.enter(line, name, key, now)
  }

  sweep(now: number): void {
    for (const [code, room] of this.rooms) {
      room.sweep(now)
      if (room.empty) this.rooms.delete(code)
    }
  }
}

/** Says why first, then hangs up. A closed line alone does not always tell the other side. */
export function refuse(line: Line, code: number, why: 'full' | 'moved' | 'old'): null {
  say(line, [why])
  line.close(code, why)
  return null
}

const say = (line: Line, message: unknown[]) => line.send(JSON.stringify(message))

function read(text: string): unknown[] {
  try {
    const message: unknown = JSON.parse(text)
    return Array.isArray(message) ? message : []
  } catch {
    return []
  }
}

/** One line of plain text. Signs that turn the direction of writing around would also turn the names next to it. */
const tidy = (text: string, longest: number) =>
  [...text.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim()].slice(0, longest).join('').trim()
