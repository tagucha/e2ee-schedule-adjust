const buttonBase = "cursor-pointer items-center justify-center disabled:cursor-not-allowed disabled:opacity-45"
const buttonHover = "enabled:hover:bg-soft enabled:hover:text-ink"
const buttonBox = "border px-4 py-[.6rem]"

export const buttonStyle = {
  normal: `inline-flex min-h-11 gap-[.45rem] leading-[1.2] ${buttonBase} ${buttonBox} border-line text-ink ${buttonHover}`,
  primary: `inline-flex min-h-11 gap-[.45rem] leading-[1.2] ${buttonBase} ${buttonBox} border-line bg-ink text-paper ${buttonHover}`,
  danger: `inline-flex min-h-11 gap-[.45rem] leading-[1.2] ${buttonBase} ${buttonBox} border-error-fg bg-error-fg text-paper ${buttonHover}`,
  ghost: "underline underline-offset-[.2em]",
  link: `inline-flex min-h-11 gap-[.45rem] leading-[1.2] ${buttonBase} ${buttonBox} border-line text-ink hover:bg-soft`,
  cell: `inline-flex min-h-11 gap-[.45rem] leading-[1.2] ${buttonBase} w-full p-1 focus-visible:focus-ring-inset ${buttonHover}`,
  calendarCell: `inline-flex min-h-11 ${buttonBase} w-full flex-col gap-0.5 p-[.3rem] select-none leading-[1.4] focus-visible:focus-ring-inset ${buttonHover}`,
  chip: `inline-flex min-h-10 gap-[.45rem] leading-[1.2] ${buttonBase} border border-line bg-paper px-[.65rem] py-[.3rem] text-sm font-bold ${buttonHover}`,
}

export const inputStyle = "h-11 w-full border border-line bg-paper px-[.65rem] py-0 leading-[1.2] aria-invalid:border-error-line"
export const selectStyle = "block h-11 w-full border border-line bg-paper ps-[.65rem] py-0 leading-[1.2] aria-invalid:border-error-line"
export const checkboxLabelStyle = "inline-flex min-h-11 items-center gap-[.6rem] text-sm"
