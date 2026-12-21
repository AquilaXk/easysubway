// Cleanroom compact 2D path geometry codec using standard binary primitives:
// - 1/16 px fixed-point relative cursor delta quantization (max error <= 0.03125 px)
// - 3-bit opcode + run-length count bit-packing: (cmdId & 0x7) | (count << 3)
// - 32-bit signed ZigZag bijection: (v << 1) ^ (v >> 31)
// - Unsigned LEB128 base-128 variable-length integer encoding
// - Fail-closed resource bounds (maxVertices <= 1,000,000, maxBytes <= 16 MiB)

export const COMMAND = Object.freeze({
  moveTo: 1,
  lineTo: 2,
  closePath: 7,
});

export const SCALE = 16;
export const MAX_QUANTIZATION_ERROR = 1 / (SCALE * 2); // 0.03125 px

export const DEFAULT_MAX_VERTICES = 1_000_000;
export const DEFAULT_MAX_BYTES = 16 * 1024 * 1024; // 16 MiB

const MAX_COMMAND_COUNT = 0x1fffffff;

/**
 * 32-bit 부호 있는 정수를 ZigZag 매핑으로 비음수 uint32로 변환한다.
 * @param {number} n
 * @returns {number}
 */
export function encodeZigZag(n) {
  const signed = n | 0;
  return ((signed << 1) ^ (signed >> 31)) >>> 0;
}

/**
 * ZigZag 인코딩된 uint32를 부호 있는 32-bit 정수로 복원한다.
 * @param {number} n
 * @returns {number}
 */
export function decodeZigZag(n) {
  const unsigned = n >>> 0;
  return (unsigned >>> 1) ^ -(unsigned & 1);
}

/**
 * uint32 값의 unsigned LEB128 바이트 길이를 계산한다.
 * @param {number} value
 * @returns {number}
 */
export function varintByteLength(value) {
  const unsigned = value >>> 0;
  if (unsigned < 1 << 7) return 1;
  if (unsigned < 1 << 14) return 2;
  if (unsigned < 1 << 21) return 3;
  if (unsigned < 1 << 28) return 4;
  return 5;
}

/**
 * uint32 값을 unsigned LEB128로 buffer에 쓰고 다음 오프셋을 반환한다.
 * @param {Uint8Array} buf
 * @param {number} offset
 * @param {number} value
 * @returns {number}
 */
export function writeVarint(buf, offset, value) {
  let remaining = value >>> 0;
  let pos = offset;
  while (remaining >= 0x80) {
    if (pos >= buf.length) {
      throw new Error("Varint write exceeded buffer length");
    }
    buf[pos] = (remaining & 0x7f) | 0x80;
    pos += 1;
    remaining >>>= 7;
  }
  if (pos >= buf.length) {
    throw new Error("Varint write exceeded buffer length");
  }
  buf[pos] = remaining;
  return pos + 1;
}

/**
 * unsigned LEB128 Varint를 읽고 { value, bytesRead }를 반환한다.
 * @param {Uint8Array} buf
 * @param {number} offset
 * @returns {{ value: number, bytesRead: number }}
 */
export function readVarint(buf, offset) {
  let acc = 0;
  let shift = 0;
  let pos = offset;
  while (pos < buf.length) {
    const octet = buf[pos];
    pos += 1;
    acc |= (octet & 0x7f) << shift;
    if ((octet & 0x80) === 0) {
      return { value: acc >>> 0, bytesRead: pos - offset };
    }
    shift += 7;
    if (shift >= 35) {
      throw new Error("Varint overflow: exceeds 32 bits");
    }
  }
  throw new Error("Varint reading exceeded buffer bounds (truncated data)");
}

/**
 * 명령 코드(하위 3비트)와 반복 횟수(상위 29비트)를 단일 uint32로 패킹한다.
 * @param {number} cmd
 * @param {number} count
 * @returns {number}
 */
export function encodeCommandInteger(cmd, count) {
  if (!Number.isInteger(count) || count <= 0 || count > MAX_COMMAND_COUNT) {
    throw new Error(`Invalid command count: ${count}`);
  }
  return ((cmd & 0x7) | (count << 3)) >>> 0;
}

/**
 * 패킹된 명령 정수를 { command, count }로 언패킹한다.
 * @param {number} commandInteger
 * @returns {{ command: number, count: number }}
 */
export function decodeCommandInteger(commandInteger) {
  const packed = commandInteger >>> 0;
  return {
    command: packed & 0x7,
    count: packed >>> 3,
  };
}

function resolveCommandId(command) {
  return typeof command === "string" ? COMMAND[command] : command;
}

/**
 * 경로 명령 배열을 1/16px 고정소수점 커서 델타 + 명령 RLE + ZigZag + LEB128로 인코딩한다.
 * @param {Array<{ command: string|number, x?: number, y?: number }>} commands
 * @param {{ maxVertices?: number, maxBytes?: number }} options
 * @returns {Uint8Array}
 */
export function encodeGeometry(
  commands,
  { maxVertices = DEFAULT_MAX_VERTICES, maxBytes = DEFAULT_MAX_BYTES } = {},
) {
  if (!Array.isArray(commands)) {
    throw new Error("commands must be an array");
  }

  const totalCommands = commands.length;
  let vertexCount = 0;
  let requiredBytes = 0;
  let cursorX = 0;
  let cursorY = 0;
  let activeRunCmd = -1;
  let activeRunLen = 0;

  // 패스 1: 좌표·상한 검증과 최종 바이트 길이 산정(중간 객체 할당 없음)
  for (let i = 0; i < totalCommands; i += 1) {
    const entry = commands[i];
    const cmdId = resolveCommandId(entry.command);
    if (cmdId !== COMMAND.moveTo && cmdId !== COMMAND.lineTo && cmdId !== COMMAND.closePath) {
      throw new Error(`Unsupported geometry command: ${entry.command}`);
    }
    if (cmdId === COMMAND.closePath) {
      if (activeRunLen > 0) {
        requiredBytes += varintByteLength(encodeCommandInteger(activeRunCmd, activeRunLen));
        activeRunCmd = -1;
        activeRunLen = 0;
      }
      requiredBytes += varintByteLength(encodeCommandInteger(COMMAND.closePath, 1));
      continue;
    }

    vertexCount += 1;
    if (vertexCount > maxVertices) {
      throw new Error(`Total vertices ${vertexCount} exceeds limit of ${maxVertices}`);
    }
    if (!Number.isFinite(entry.x) || !Number.isFinite(entry.y)) {
      throw new Error(`Invalid coordinates for command ${entry.command}: (${entry.x}, ${entry.y})`);
    }
    if (activeRunCmd === cmdId) {
      activeRunLen += 1;
    } else {
      if (activeRunLen > 0) {
        requiredBytes += varintByteLength(encodeCommandInteger(activeRunCmd, activeRunLen));
      }
      activeRunCmd = cmdId;
      activeRunLen = 1;
    }

    const qx = Math.round(entry.x * SCALE);
    const qy = Math.round(entry.y * SCALE);
    requiredBytes += varintByteLength(encodeZigZag(qx - cursorX));
    requiredBytes += varintByteLength(encodeZigZag(qy - cursorY));
    cursorX = qx;
    cursorY = qy;
  }

  if (activeRunLen > 0) {
    requiredBytes += varintByteLength(encodeCommandInteger(activeRunCmd, activeRunLen));
  }
  if (requiredBytes > maxBytes) {
    throw new Error(
      `Encoded geometry size ${requiredBytes} bytes exceeds limit of ${maxBytes} bytes`,
    );
  }

  // 패스 2: 단일 정확한 크기 버퍼에 RLE 명령 헤더와 ZigZag 델타 직렬화
  const out = new Uint8Array(requiredBytes);
  let writePos = 0;
  cursorX = 0;
  cursorY = 0;
  let idx = 0;

  while (idx < totalCommands) {
    const cmdId = resolveCommandId(commands[idx].command);
    if (cmdId === COMMAND.closePath) {
      writePos = writeVarint(out, writePos, encodeCommandInteger(COMMAND.closePath, 1));
      idx += 1;
      continue;
    }

    let runEnd = idx + 1;
    while (runEnd < totalCommands && resolveCommandId(commands[runEnd].command) === cmdId) {
      runEnd += 1;
    }

    writePos = writeVarint(out, writePos, encodeCommandInteger(cmdId, runEnd - idx));
    for (let j = idx; j < runEnd; j += 1) {
      const pt = commands[j];
      const qx = Math.round(pt.x * SCALE);
      const qy = Math.round(pt.y * SCALE);
      writePos = writeVarint(out, writePos, encodeZigZag(qx - cursorX));
      writePos = writeVarint(out, writePos, encodeZigZag(qy - cursorY));
      cursorX = qx;
      cursorY = qy;
    }
    idx = runEnd;
  }

  return writePos === out.length ? out : out.subarray(0, writePos);
}

/**
 * 인코딩된 기하 바이트를 디코딩하여 명령 배열을 반환한다.
 * 핫 루프의 Varint 디코딩을 인라이닝해 중간 객체 할당을 피한다.
 * @param {Uint8Array} bytes
 * @param {{ maxVertices?: number, maxBytes?: number }} options
 * @returns {Array<{ command: string, x?: number, y?: number }>}
 */
export function decodeGeometry(
  bytes,
  { maxVertices = DEFAULT_MAX_VERTICES, maxBytes = DEFAULT_MAX_BYTES } = {},
) {
  if (!(bytes instanceof Uint8Array)) {
    throw new Error("bytes must be a Uint8Array");
  }
  if (bytes.byteLength > maxBytes) {
    throw new Error(`Geometry byte length ${bytes.byteLength} exceeds limit of ${maxBytes}`);
  }

  const commands = [];
  const len = bytes.length;
  let pos = 0;
  let cursorX = 0;
  let cursorY = 0;
  let vertexCount = 0;

  const nextUint32 = () => {
    let acc = 0;
    let shift = 0;
    while (pos < len) {
      const octet = bytes[pos];
      pos += 1;
      acc |= (octet & 0x7f) << shift;
      if ((octet & 0x80) === 0) {
        return acc >>> 0;
      }
      shift += 7;
      if (shift >= 35) {
        throw new Error("Varint overflow: exceeds 32 bits");
      }
    }
    throw new Error("Varint reading exceeded buffer bounds (truncated data)");
  };

  while (pos < len) {
    const cmdInt = nextUint32();
    const cmd = cmdInt & 0x7;
    const count = cmdInt >>> 3;

    if (cmd === COMMAND.closePath) {
      for (let i = 0; i < count; i += 1) {
        commands.push({ command: "closePath" });
      }
    } else if (cmd === COMMAND.moveTo || cmd === COMMAND.lineTo) {
      const cmdName = cmd === COMMAND.moveTo ? "moveTo" : "lineTo";
      for (let i = 0; i < count; i += 1) {
        vertexCount += 1;
        if (vertexCount > maxVertices) {
          throw new Error(`Decoded vertices ${vertexCount} exceeds limit of ${maxVertices}`);
        }
        const zzX = nextUint32();
        const zzY = nextUint32();
        cursorX += (zzX >>> 1) ^ -(zzX & 1);
        cursorY += (zzY >>> 1) ^ -(zzY & 1);
        commands.push({
          command: cmdName,
          x: cursorX / SCALE,
          y: cursorY / SCALE,
        });
      }
    } else {
      throw new Error(`Unknown geometry command ID ${cmd}`);
    }
  }

  return commands;
}
