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

/**
 * One screenshot in the reader's theme, selected by the browser: the dark
 * capture ships only to dark-scheme readers, so a first view never downloads
 * both themes. `name` has no `-light`/`-dark` suffix. `theme` forces a
 * capture when the page theme (a stored choice) disagrees with the system
 * scheme the media query follows; `media` trusts the scheme.
 */
export function ThemedPictureImage({
    name,
    alt,
    theme = 'media',
    ...props
}: { name: string; alt: string; theme?: 'media' | 'dark' | 'light' } & Omit<
    ComponentProps<'img'>,
    'src' | 'alt'
>) {
    const media = theme === 'media' ? '(prefers-color-scheme: dark)' : undefined
    return (
        <picture>
            {theme === 'light' ? (
                <>
                    <source srcSet={`/product/${name}-light.avif`} type="image/avif" />
                    <source srcSet={`/product/${name}-light.webp`} type="image/webp" />
                </>
            ) : (
                <>
                    <source media={media} srcSet={`/product/${name}-dark.avif`} type="image/avif" />
                    <source media={media} srcSet={`/product/${name}-dark.webp`} type="image/webp" />
                    {theme === 'media' ? (
                        <source srcSet={`/product/${name}-light.avif`} type="image/avif" />
                    ) : null}
                </>
            )}
            <img
                src={`/product/${name}-${theme === 'dark' ? 'dark' : 'light'}.webp`}
                alt={alt}
                {...props}
            />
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

/**
 * Three screens of the phone app side by side; on a narrow page the row scrolls. The files are
 * `app-<name>-light` and `app-<name>-dark`, taken on an Android emulator with the demo workspace.
 */
export function PhoneScreens({
    screens,
}: {
    screens: readonly { readonly name: string; readonly alt: string }[]
}) {
    return (
        <div className="phone-screens" tabIndex={0} role="group">
            {screens.map(({ name, alt }) => (
                <span key={name} className="themed-product-image">
                    <ProductImage
                        name={`app-${name}-light`}
                        alt={alt}
                        width={720}
                        height={1600}
                        loading="lazy"
                        className="themed-product-light"
                    />
                    <ProductImage
                        name={`app-${name}-dark`}
                        alt=""
                        aria-hidden="true"
                        width={720}
                        height={1600}
                        loading="lazy"
                        className="themed-product-dark"
                    />
                </span>
            ))}
        </div>
    )
}
