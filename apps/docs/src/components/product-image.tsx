import type { ComponentProps } from 'react'

/** A product screenshot: AVIF where supported, the WebP otherwise. `name` has no extension. */
export function ProductImage({
    name,
    alt,
    ...props
}: { name: string; alt: string } & Omit<ComponentProps<'img'>, 'src' | 'alt'>) {
    return (
        <picture>
            <source srcSet={`/product/${name}.avif`} type="image/avif" />
            <img src={`/product/${name}.webp`} alt={alt} {...props} />
        </picture>
    )
}

/** A screenshot in the reader's theme: both captures are in the page and CSS shows one. */
export function ThemedProductImage({ name, alt }: { name: string; alt: string }) {
    return (
        <span className="themed-product-image">
            <ProductImage
                name={`${name}-light`}
                alt={alt}
                width={1440}
                height={1000}
                className="themed-product-light"
            />
            <ProductImage
                name={`${name}-dark`}
                alt=""
                aria-hidden="true"
                width={1440}
                height={1000}
                loading="lazy"
                className="themed-product-dark"
            />
        </span>
    )
}
