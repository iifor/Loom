import { createRoot, type Root } from 'react-dom/client'

type RendererRootHotData = {
  loomRendererRoot?: Root
}

export function getOrCreateRendererRoot(
  container: HTMLElement,
  hotData?: RendererRootHotData
): Root {
  const existingRoot = hotData?.loomRendererRoot
  if (existingRoot) {
    return existingRoot
  }
  const root = createRoot(container)
  if (hotData) {
    hotData.loomRendererRoot = root
  }
  return root
}
