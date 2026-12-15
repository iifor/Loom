import type { JSX } from 'react'
import type { ChatDemoCopy, ChatDemoFrame } from './chat-ui-here-feature-tip-demo'
/** Boxes size to their labels; the arrows share what is left of the row. Also drawn still in Settings. */
export function FlowDiagram({
  flow,
  frame
}: {
  flow: ChatDemoCopy['flow']
  frame: Pick<ChatDemoFrame, 'nodes' | 'arrows'>
}): JSX.Element {
  return (
    <div className="flex items-end pt-[5px] pb-[10px]">
      {flow.map((node, index) => (
        <div key={node.name} className="contents">
          <span
            data-on={index < frame.nodes}
            className="flex h-[30px] shrink-0 scale-[0.94] items-center rounded-[7px] border border-[color:color-mix(in_srgb,var(--chart-3)_55%,transparent)] bg-[color-mix(in_srgb,var(--chart-1)_16%,var(--chat-canvas))] px-[9px] text-[10.5px] font-medium whitespace-nowrap text-chat-foreground-strong opacity-0 transition-[opacity,scale] duration-300 ease-out data-[on=true]:scale-100 data-[on=true]:opacity-100"
          >
            {node.name}
          </span>
          {node.arrow !== null ? (
            <span
              data-on={index < frame.arrows}
              className="group/arrow flex min-w-[20px] flex-1 flex-col items-center gap-[4px] px-[4px]"
            >
              {/* Centred over the arrow without widening it, so long labels never push the boxes out. */}
              <span className="relative h-[12px] w-full">
                <span className="absolute left-1/2 -translate-x-1/2 text-[9px] leading-[12px] whitespace-nowrap text-chat-foreground-faint opacity-0 transition-opacity delay-100 duration-300 group-data-[on=true]/arrow:opacity-100">
                  {node.arrow}
                </span>
              </span>
              <span className="flex h-[30px] w-full items-center">
                <span className="h-[1.25px] flex-1 origin-left scale-x-0 bg-chart-3 transition-[scale] duration-300 ease-in-out group-data-[on=true]/arrow:scale-x-100" />
                <svg
                  viewBox="0 0 4 6"
                  fill="none"
                  className="-ml-px h-1.5 w-1 stroke-chart-3 opacity-0 transition-opacity delay-250 duration-100 [stroke-width:1.25] group-data-[on=true]/arrow:opacity-100"
                >
                  <path d="M0 0 L4 3 L0 6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
            </span>
          ) : null}
        </div>
      ))}
    </div>
  )
}
