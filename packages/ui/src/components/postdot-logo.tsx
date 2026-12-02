import type { SVGProps } from 'react'

import { cn } from '../lib/utils'

/** Theme-aware mark; named parts support future explicitly designed motion. */
function PostdotLogo({ className, 'aria-label': ariaLabel, ...props }: SVGProps<SVGSVGElement>) {
    return (
        <svg
            viewBox="0 0 128 128"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            className={cn('block', className)}
            aria-label={ariaLabel}
            aria-hidden={ariaLabel === undefined ? true : undefined}
            role={ariaLabel === undefined ? undefined : 'img'}
            {...props}>
            <path
                opacity="0.42"
                d="M18 76H61.5L30.2 109.2C25.4 113.8 18 110.4 18 103.8V76Z"
                fill="currentColor"
                data-part="tail"
            />
            <path
                d="M48.5 18H79.5A30.5 30.5 0 0 1 79.5 79H31A13 13 0 0 0 18 92V48.5A30.5 30.5 0 0 1 48.5 18ZM54 38.5A5 5 0 0 0 49 43.5V53.5A5 5 0 0 0 59 53.5V43.5A5 5 0 0 0 54 38.5ZM78 38.5A5 5 0 0 0 73 43.5V53.5A5 5 0 0 0 83 53.5V43.5A5 5 0 0 0 78 38.5Z"
                fill="currentColor"
                fillRule="evenodd"
                clipRule="evenodd"
                data-part="head"
            />
        </svg>
    )
}
export { PostdotLogo }
