import type { Meta, StoryObj } from "@storybook/react-vite"
import { App } from "../App"

const meta = { component: App, parameters: { a11y: { test: "error" } } } satisfies Meta<typeof App>
export default meta
export const Default: StoryObj<typeof meta> = {}
