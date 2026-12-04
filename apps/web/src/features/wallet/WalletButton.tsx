import { xLayer } from '@tapelab/tapeout/chain'
import { useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi'
import { Button } from '@/components/ui/button'
import { shortAddress } from '@/lib/utils'

export function WalletButton() {
  const { address, isConnected, chainId } = useAccount()
  const { connect, connectors, isPending } = useConnect()
  const { disconnect } = useDisconnect()
  const { switchChain, isPending: switching } = useSwitchChain()
  const injected = connectors[0]

  if (!isConnected || !address) {
    return (
      <Button size="sm" disabled={!injected || isPending} onClick={() => injected && connect({ connector: injected })}>
        {injected ? (isPending ? 'Connecting…' : 'Connect') : 'No wallet'}
      </Button>
    )
  }

  return (
    <div className="flex items-center gap-2">
      {chainId !== xLayer.id && (
        <Button size="sm" variant="outline" disabled={switching} onClick={() => switchChain({ chainId: xLayer.id })}>
          X Layer
        </Button>
      )}
      <button
        className="h-7 rounded-full border border-[#3d3d3d] px-3 text-xs text-white hover:border-white"
        onClick={() => disconnect()}
        title="Disconnect"
      >
        {shortAddress(address)}
      </button>
    </div>
  )
}
