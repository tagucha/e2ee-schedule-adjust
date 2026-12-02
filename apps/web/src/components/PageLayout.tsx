import type { ComponentProps } from "react"

export function PageLayout(props: ComponentProps<"main">) {
  return <main className="@container mx-auto grid w-[min(100%-2rem,1180px)] grid-cols-1 gap-6 pt-8 pb-20 max-md:gap-4 max-md:pt-4 max-md:pb-12" {...props} />
}
