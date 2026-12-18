import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description:
                    'Mediciones, flujos de publicación y las decisiones detrás de Postdot.',
            },
            alternatives: {
                title: 'Alternativas',
                description:
                    'Compare herramientas de publicación en redes sociales por sus flujos, equipos, integraciones y propiedad.',
                indexTitle: 'Alternativas de publicación en redes sociales',
                indexDescription:
                    'Compare Postdot con Postiz, Mixpost y PostFast en proyectos, canales compartidos, equipos, idiomas, automatización, plataformas y propiedad.',
            },
            features: {
                title: 'Publicar con Postdot',
                description:
                    'Un solo espacio para su publicación, desde canales manuales hasta flujos con agentes.',
            },
        },
        rssFeed: 'Fuente RSS',
        readArticle: 'Leer el artículo',
        readMore: 'Leer más',
        home: 'Inicio',
        breadcrumb: 'Migas de pan',
        byAuthor: name => `Por ${name}`,
        reviewed: 'Revisado el ',
        readAsMarkdown: 'Leer como Markdown',
        onThisPage: 'En esta página',
        onThisPageLabel: 'En esta página',
        installPostdot: 'Instalar Postdot',
        comparisonTableLabel: 'Tabla de comparación',
        jumpsLabel: 'Secciones de la comparación',
        whichToolFits: '¿Qué herramienta encaja?',
        atAGlance: 'De un vistazo',
    },
    alternativesIndex: {
        intro: 'Compare Postdot con Postiz, Mixpost y PostFast en el trabajo que hace: planificar publicaciones, compartir destinos, gestionar personas y conectar sus herramientas.',
        vsTitle: name => `Postdot frente a ${name}`,
        compareCta: name => `Comparar Postdot y ${name}`,
        methodHeading: 'Las mismas preguntas, decisiones distintas',
        methodFirst:
            'Cada comparación cubre proyectos y equipos, canales compartidos y manuales, compatibilidad de plataformas, idiomas, automatización, propiedad y operación. El análisis examina entonces qué cambian esas diferencias para su trabajo.',
        methodSecond:
            'Postdot reúne espacios de trabajo, proyectos y canales reutilizables en un solo plan de publicación. Los colaboradores pueden trabajar en inglés, francés, español o alemán, preparar borradores con agentes o n8n, y terminar publicaciones manuales junto a las automatizadas.',
        methodTryBefore: 'Lea la ',
        methodGuideLink: 'guía de primera publicación',
        methodTryMiddle: ' para probar el flujo, o ',
        methodFeaturesLink: 'explore la publicación con Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: '¿Qué herramienta encaja con su flujo?',
        choosePostdot: 'Elija Postdot para',
        chooseFor: name => `Elija ${name} para`,
        tryHeading: 'Pruebe Postdot en su propia máquina',
        tryBody:
            'Un solo contenedor Docker, con sus publicaciones y medios en un solo volumen. Instálelo en pocos comandos, añada un canal manual y planifique su próxima publicación antes de conectar ninguna cuenta.',
        tryInstall: 'Instalar Postdot',
        tryNetworks: 'Redes compatibles',
        tryAlt: 'Postdot Studio: una publicación preparada para cuatro canales, con una vista previa para cada uno',
        compareHeading: 'Compare los flujos',
        caption: 'Capacidades y ediciones documentadas. Cada celda enlaza a su fuente.',
        scrollHint: 'Desplace la tabla horizontalmente para comparar ediciones.',
        capability: 'Capacidad',
        source: 'Fuente',
        sourceAria: (column, dimension) => `Fuente: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot y ${name}: capacidades por edición`,
        matrixAria: name => `Comparación de capacidades de ${name}`,
        readingNote:
            'En una pantalla estrecha, desplace la tabla para comparar columnas. «Sin confirmar» identifica una capacidad que no hemos establecido desde la documentación revisada.',
    },
    legalPage: { lastUpdated: 'Última actualización el' },
    legal: {
        title: 'Aviso legal',
        description: 'Información del editor y del alojamiento del sitio de Postdot.',
        updated: '23 de octubre de 2026',
        publisherHeading: 'Editor',
        publisherBefore: 'El sitio postdot.app lo publica ',
        publisherAfter: ', que también es el director de la publicación. Contacto: ',
        hostingHeading: 'Alojamiento',
        softwareHeading: 'Software y contenido',
        softwareBefore:
            'Postdot es software libre bajo la licencia AGPL-3.0-only; el código fuente está disponible en ',
        softwareAfter:
            '. Las licencias y avisos de terceros se conservan en el repositorio. El nombre, el logotipo y los textos de este sitio no están cubiertos por esa licencia salvo que se indique lo contrario.',
        personalHeading: 'Datos personales',
        personalBefore: 'Consulte la ',
        personalLink: 'política de privacidad',
        personalAfter: ' para saber qué recopila el sitio y cómo controlarlo.',
    },
    privacy: {
        title: 'Política de privacidad',
        description: 'Qué recopila el sitio de Postdot, por qué, y cómo controlarlo.',
        updated: '23 de octubre de 2026',
        introFirst:
            'Esta política cubre el sitio web y la documentación de Postdot en postdot.app. Una instalación autoalojada solo envía informes de errores del navegador si su administrador los activa y elige un rastreador.',
        introBefore: 'Para el software, lea ',
        introLinkFirst: 'Datos de la aplicación y privacidad',
        introMiddle: ' y ',
        introLinkSecond: 'Eliminar datos de la aplicación',
        introAfter:
            '. El operador de su instalación proporciona su propia política y gestiona sus solicitudes de datos.',
        responsibleHeading: 'Quién es responsable',
        responsibleAfter:
            ' publica el sitio y es responsable de los datos aquí descritos. Contacto: ',
        audienceHeading: 'Medición de audiencia',
        audienceBefore: 'El sitio mide las visitas con ',
        audienceAfter:
            '. Esta medición no establece ninguna cookie, no le sigue entre sitios y no conserva ningún identificador que apunte a usted. Respeta el ajuste Do Not Track de su navegador. Solo se usa para saber qué páginas se leen.',
        errorHeading: 'Informes de errores del navegador',
        errorBefore:
            'El sitio envía informes limitados de errores del navegador a un rastreador que opera el editor. Respeta Do Not Track. Vea ',
        errorLink: 'qué contiene un informe de errores',
        errorAfter: '.',
        replayHeading: 'Reproducción de sesión y mapas de calor (solo si lo permite)',
        replayFirst:
            'Si acepta todo, o activa Analytics en los ajustes de cookies, aproximadamente el 15 por ciento de las sesiones pueden grabarse con la misma instalación: vistas de página, clics, desplazamiento y movimiento del ratón. El texto que escribe se enmascara antes de salir de su navegador. Las grabaciones se usan para encontrar páginas confusas y no se comparten. Si rechaza, o no responde, nada de esto se ejecuta.',
        replayBefore: 'Su elección se guarda en una cookie llamada ',
        replayAfter: ' durante 12 meses. Puede cambiarla en cualquier momento:',
        feedbackHeading: 'Comentarios en las páginas',
        feedbackBody:
            'Cuando envía comentarios al final de una página de documentación, su mensaje y su valoración se publican públicamente como un comentario en una discusión de GitHub del repositorio de Postdot, mediante una aplicación de GitHub. No incluya información personal. GitHub la procesa bajo su propia declaración de privacidad. Una nota en el almacenamiento local de su navegador recuerda que ya valoró una página.',
        hostingHeading: 'Alojamiento',
        hostingBefore: 'El sitio lo sirve ',
        hostingAfter:
            '. Como cualquier alojamiento, procesa datos técnicos de la solicitud (como su dirección IP) para entregar las páginas y proteger el servicio.',
        rightsHeading: 'Sus derechos',
        rightsBody:
            'Puede solicitar acceso, corrección o eliminación de los datos sobre usted, y oponerse a su tratamiento, a través del canal de contacto anterior. Si está en la Unión Europea también puede reclamar ante su autoridad de protección de datos (en Francia, la CNIL).',
    },
    consent: {
        intro: {
            title: '¿Ayudas a mejorar este sitio?',
            body: 'Las visitas se cuentan de forma anónima y siempre activa. Con tu permiso, también estudiamos una muestra de visitas, ocultando todo lo que escribas.',
            privacyLink: 'Privacidad',
            allow: 'Permitir',
            decline: 'Rechazar',
            choose: 'Elegir',
        },
        settings: {
            title: 'Tu privacidad',
            body: 'Elige qué puede ejecutarse en este sitio. Puedes cambiarlo en cualquier momento.',
            privacyLink: 'Política de privacidad',
            save: 'Guardar opciones',
        },
        categories: {
            essential: {
                label: 'Esencial',
                description: 'Mantiene el sitio funcionando y recuerda tus opciones.',
                details:
                    'Guarda esta opción en una cookie llamada postdot-consent durante 12 meses, y tu tema y valoraciones de página en tu navegador. Nada sale de tu dispositivo.',
            },
            analytics: {
                label: 'Analítica',
                description:
                    'Nos ayuda a ver cómo se mueven los lectores por el sitio, para mejorarlo.',
                details:
                    'Analiza una muestra de visitas en nuestro propio servidor de analítica, ocultando todo el texto escrito. Los recuentos anónimos de visitas no necesitan consentimiento ni cookies; siguen activos en ambos casos.',
            },
        },
    },
}

export default copy
