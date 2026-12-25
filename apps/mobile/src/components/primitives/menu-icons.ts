import type { MenuIcon } from './menu-types'

/** Solar's glyphs as Android draws them. `scripts/mobile-menu-icons.ts` writes them from `Icon.tsx`. */
export const MENU_ICONS: Record<MenuIcon, number> = {
    camera: require('../../../assets/menu/camera.xml'),
    check: require('../../../assets/menu/check.xml'),
    chevronLeft: require('../../../assets/menu/chevronLeft.xml'),
    chevronRight: require('../../../assets/menu/chevronRight.xml'),
    close: require('../../../assets/menu/close.xml'),
    cpu: require('../../../assets/menu/cpu.xml'),
    folder: require('../../../assets/menu/folder.xml'),
    palette: require('../../../assets/menu/palette.xml'),
    repeat: require('../../../assets/menu/repeat.xml'),
    restart: require('../../../assets/menu/restart.xml'),
    copy: require('../../../assets/menu/copy.xml'),
    gallery: require('../../../assets/menu/gallery.xml'),
    layers: require('../../../assets/menu/layers.xml'),
    lightbulb: require('../../../assets/menu/lightbulb.xml'),
    mention: require('../../../assets/menu/mention.xml'),
    pen: require('../../../assets/menu/pen.xml'),
    pin: require('../../../assets/menu/pin.xml'),
    plug: require('../../../assets/menu/plug.xml'),
    plus: require('../../../assets/menu/plus.xml'),
    settings: require('../../../assets/menu/settings.xml'),
    share: require('../../../assets/menu/share.xml'),
    trash: require('../../../assets/menu/trash.xml'),
    upload: require('../../../assets/menu/upload.xml'),
}
