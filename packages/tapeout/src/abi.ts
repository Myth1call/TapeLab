export const processorAbi = [
  {
    type: 'function',
    name: 'nextId',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'circuitInfo',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [
      { name: 'nIn', type: 'uint32' },
      { name: 'nOut', type: 'uint32' },
      { name: 'nState', type: 'uint32' },
      { name: 'gateCount', type: 'uint32' },
    ],
  },
  {
    type: 'function',
    name: 'netlist',
    stateMutability: 'view',
    inputs: [{ name: 'id', type: 'uint256' }],
    outputs: [{ name: '', type: 'bytes' }],
  },
  {
    type: 'function',
    name: 'eval',
    stateMutability: 'view',
    inputs: [
      { name: 'id', type: 'uint256' },
      { name: 'inputs', type: 'bytes' },
    ],
    outputs: [{ name: '', type: 'bytes' }],
  },
  {
    type: 'function',
    name: 'step',
    stateMutability: 'view',
    inputs: [
      { name: 'id', type: 'uint256' },
      { name: 'state', type: 'bytes' },
      { name: 'inputs', type: 'bytes' },
    ],
    outputs: [
      { name: 'newState', type: 'bytes' },
      { name: 'outputs', type: 'bytes' },
    ],
  },
  {
    type: 'function',
    name: 'tapeout',
    stateMutability: 'payable',
    inputs: [
      { name: 'netlist', type: 'bytes' },
      { name: 'nIn', type: 'uint32' },
      { name: 'nOut', type: 'uint32' },
    ],
    outputs: [{ name: 'id', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'TAPEOUT_FEE',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const

export const factoryAbi = [
  {
    type: 'function',
    name: 'cpuCount',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'cpuAt',
    stateMutability: 'view',
    inputs: [{ name: 'index', type: 'uint256' }],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'isCPU',
    stateMutability: 'view',
    inputs: [{ name: 'cpu', type: 'address' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'isSealed',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const

export const beaconAbi = [
  {
    type: 'function',
    name: 'implementation',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
  },
] as const
