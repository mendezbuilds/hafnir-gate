// Auto-generated from HafnirFixedSupplyERC20.sol (solc 0.8.39, evmVersion: paris)
export const FIXED_SUPPLY_ERC20_ABI = [
  {
    "inputs": [
      {
        "internalType": "string",
        "name": "_name",
        "type": "string"
      },
      {
        "internalType": "string",
        "name": "_symbol",
        "type": "string"
      },
      {
        "internalType": "uint8",
        "name": "_decimals",
        "type": "uint8"
      },
      {
        "internalType": "uint256",
        "name": "_totalSupply",
        "type": "uint256"
      }
    ],
    "stateMutability": "nonpayable",
    "type": "constructor"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "address",
        "name": "owner",
        "type": "address"
      },
      {
        "indexed": true,
        "internalType": "address",
        "name": "spender",
        "type": "address"
      },
      {
        "indexed": false,
        "internalType": "uint256",
        "name": "value",
        "type": "uint256"
      }
    ],
    "name": "Approval",
    "type": "event"
  },
  {
    "anonymous": false,
    "inputs": [
      {
        "indexed": true,
        "internalType": "address",
        "name": "from",
        "type": "address"
      },
      {
        "indexed": true,
        "internalType": "address",
        "name": "to",
        "type": "address"
      },
      {
        "indexed": false,
        "internalType": "uint256",
        "name": "value",
        "type": "uint256"
      }
    ],
    "name": "Transfer",
    "type": "event"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      },
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "name": "allowance",
    "outputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "spender",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "value",
        "type": "uint256"
      }
    ],
    "name": "approve",
    "outputs": [
      {
        "internalType": "bool",
        "name": "",
        "type": "bool"
      }
    ],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "",
        "type": "address"
      }
    ],
    "name": "balanceOf",
    "outputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "decimals",
    "outputs": [
      {
        "internalType": "uint8",
        "name": "",
        "type": "uint8"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "name",
    "outputs": [
      {
        "internalType": "string",
        "name": "",
        "type": "string"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "symbol",
    "outputs": [
      {
        "internalType": "string",
        "name": "",
        "type": "string"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [],
    "name": "totalSupply",
    "outputs": [
      {
        "internalType": "uint256",
        "name": "",
        "type": "uint256"
      }
    ],
    "stateMutability": "view",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "to",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "value",
        "type": "uint256"
      }
    ],
    "name": "transfer",
    "outputs": [
      {
        "internalType": "bool",
        "name": "",
        "type": "bool"
      }
    ],
    "stateMutability": "nonpayable",
    "type": "function"
  },
  {
    "inputs": [
      {
        "internalType": "address",
        "name": "from",
        "type": "address"
      },
      {
        "internalType": "address",
        "name": "to",
        "type": "address"
      },
      {
        "internalType": "uint256",
        "name": "value",
        "type": "uint256"
      }
    ],
    "name": "transferFrom",
    "outputs": [
      {
        "internalType": "bool",
        "name": "",
        "type": "bool"
      }
    ],
    "stateMutability": "nonpayable",
    "type": "function"
  }
] as const;

export const FIXED_SUPPLY_ERC20_BYTECODE = "0x60c060405234801561001057600080fd5b50604051610ab8380380610ab883398101604081905261002f9161019d565b600081116100715760405162461bcd60e51b815260206004820152600b60248201526a5a45524f5f535550504c5960a81b604482015260640160405180910390fd5b600061007d85826102bc565b50600161008a84826102bc565b5060ff821660805260a0819052336000818152600260209081526040808320859055518481527fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef910160405180910390a35050505061037e565b634e487b7160e01b600052604160045260246000fd5b600082601f83011261010b57600080fd5b81516001600160401b03811115610124576101246100e4565b604051601f8201601f19908116603f011681016001600160401b0381118282101715610152576101526100e4565b60405281815283820160200185101561016a57600080fd5b60005b828110156101895760208186018101518383018201520161016d565b506000918101602001919091529392505050565b600080600080608085870312156101b357600080fd5b84516001600160401b038111156101c957600080fd5b6101d5878288016100fa565b602087015190955090506001600160401b038111156101f357600080fd5b6101ff878288016100fa565b935050604085015160ff8116811461021657600080fd5b6060959095015193969295505050565b600181811c9082168061023a57607f821691505b60208210810361025a57634e487b7160e01b600052602260045260246000fd5b50919050565b601f8211156102b757828211156102b757806000526020600020601f840160051c602085101561028e575060005b90810190601f840160051c0360005b818110156102b35760008382015560010161029d565b5050505b505050565b81516001600160401b038111156102d5576102d56100e4565b6102e9816102e38454610226565b84610260565b6020601f82116001811461031d57600083156103055750848201515b600019600385901b1c1916600184901b178455610377565b600084815260208120601f198516915b8281101561034d578785015182556020948501946001909201910161032d565b508482101561036b5786840151600019600387901b60f8161c191681555b505060018360011b0184555b5050505050565b60805160a0516107166103a2600039600060de0152600061012601526107166000f3fe608060405234801561001057600080fd5b50600436106100935760003560e01c8063313ce56711610066578063313ce5671461012157806370a082311461015a57806395d89b411461017a578063a9059cbb14610182578063dd62ed3e1461019557600080fd5b806306fdde0314610098578063095ea7b3146100b657806318160ddd146100d957806323b872dd1461010e575b600080fd5b6100a06101c0565b6040516100ad9190610580565b60405180910390f35b6100c96100c43660046105ea565b61024e565b60405190151581526020016100ad565b6101007f000000000000000000000000000000000000000000000000000000000000000081565b6040519081526020016100ad565b6100c961011c366004610614565b6102ba565b6101487f000000000000000000000000000000000000000000000000000000000000000081565b60405160ff90911681526020016100ad565b610100610168366004610651565b60026020526000908152604090205481565b6100a0610472565b6100c96101903660046105ea565b61047f565b6101006101a3366004610673565b600360209081526000928352604080842090915290825290205481565b600080546101cd906106a6565b80601f01602080910402602001604051908101604052809291908181526020018280546101f9906106a6565b80156102465780601f1061021b57610100808354040283529160200191610246565b820191906000526020600020905b81548152906001019060200180831161022957829003601f168201915b505050505081565b3360008181526003602090815260408083206001600160a01b038716808552925280832085905551919290917f8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925906102a99086815260200190565b60405180910390a350600192915050565b60006001600160a01b0383166103035760405162461bcd60e51b81526020600482015260096024820152682d22a927afa0a2222960b91b60448201526064015b60405180910390fd5b6001600160a01b038416600090815260036020908152604080832033845290915290205460001981146103a257828110156103795760405162461bcd60e51b8152602060048201526016602482015275494e53554646494349454e545f414c4c4f57414e434560501b60448201526064016102fa565b6001600160a01b0385166000908152600360209081526040808320338452909152902083820390555b6001600160a01b038516600090815260026020526040902054838110156103fe5760405162461bcd60e51b815260206004820152601060248201526f125394d551919250d251539517d0905360821b60448201526064016102fa565b6001600160a01b0380871660008181526002602052604080822088860390559288168082529083902080548801905591517fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef9061045e9088815260200190565b60405180910390a350600195945050505050565b600180546101cd906106a6565b60006001600160a01b0383166104c35760405162461bcd60e51b81526020600482015260096024820152682d22a927afa0a2222960b91b60448201526064016102fa565b33600090815260026020526040902054828110156105165760405162461bcd60e51b815260206004820152601060248201526f125394d551919250d251539517d0905360821b60448201526064016102fa565b33600081815260026020908152604080832087860390556001600160a01b03881680845292819020805488019055518681529192917fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef910160405180910390a35060019392505050565b602081526000825180602084015260005b818110156105ae5760208186018101516040868401015201610591565b506000604082850101526040601f19601f83011684010191505092915050565b80356001600160a01b03811681146105e557600080fd5b919050565b600080604083850312156105fd57600080fd5b610606836105ce565b946020939093013593505050565b60008060006060848603121561062957600080fd5b610632846105ce565b9250610640602085016105ce565b929592945050506040919091013590565b60006020828403121561066357600080fd5b61066c826105ce565b9392505050565b6000806040838503121561068657600080fd5b61068f836105ce565b915061069d602084016105ce565b90509250929050565b600181811c908216806106ba57607f821691505b6020821081036106da57634e487b7160e01b600052602260045260246000fd5b5091905056fea26469706673582212203089424b09e3dab7bc6d21e3e0b9e8013094f33b2d43d3c4f3b2df60a3cabc4b64736f6c63430008270033" as const;

export const FIXED_SUPPLY_ERC20_RUNTIME_BYTECODE =
  FIXED_SUPPLY_ERC20_BYTECODE.slice(-3628);

export const FIXED_SUPPLY_ERC20_IMMUTABLE_RANGES = [
  { startByte: 222, lengthBytes: 32 },
  { startByte: 294, lengthBytes: 32 },
] as const;

/**
 * Compares deployed EVM runtime bytecode against the compiled HafnirFixedSupplyERC20
 * runtime template, masking only the exact `totalSupply` (byte 222) and `decimals`
 * (byte 294) immutable slots.
 */
export function matchesFixedSupplyErc20RuntimeBytecode(
  deployedHex: string | null | undefined,
): boolean {
  if (!deployedHex) return false;
  const clean = deployedHex.trim().toLowerCase().replace(/^0x/, "");
  const template = FIXED_SUPPLY_ERC20_RUNTIME_BYTECODE.toLowerCase();
  if (clean.length !== template.length || clean.length === 0) {
    return false;
  }

  const maskedCharRanges = FIXED_SUPPLY_ERC20_IMMUTABLE_RANGES.map((r) => ({
    start: r.startByte * 2,
    end: (r.startByte + r.lengthBytes) * 2,
  }));

  let cursor = 0;
  for (const range of maskedCharRanges) {
    if (clean.slice(cursor, range.start) !== template.slice(cursor, range.start)) {
      return false;
    }
    cursor = range.end;
  }
  return clean.slice(cursor) === template.slice(cursor);
}
