import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: programador de redes sociales autohospedado',
        description:
            'Escribe, adapta y programa publicaciones por canal en una aplicación abierta y autohospedada. Una imagen Docker, SQLite o PostgreSQL, y una CLI, una API y un MCP para agentes.',
    },
    header: {
        skipToContent: 'Saltar al contenido',
        primaryNavigation: 'Navegación principal',
        home: 'Inicio de Postdot',
        menu: 'Menú',
        install: 'Instalar',
        product: 'Producto',
        alternatives: 'Alternativas',
        blog: 'Blog',
        documentation: 'Documentación',
    },
    languageMenu: {
        label: 'Elegir idioma',
    },
    footer: {
        home: 'Inicio de Postdot',
        documentationLinks: 'Enlaces a la documentación',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Visita a Studio',
            forAgents: 'Para agentes',
            questions: 'Preguntas',
            publishingWorkflows: 'Flujos de publicación',
            alternatives: 'Alternativas',
            blog: 'Blog',
        },
        guides: {
            heading: 'Guías',
            installation: 'Instalación',
            apiAndCli: 'API y CLI',
            operations: 'Operaciones',
            stability: 'Estabilidad',
            help: 'Obtener ayuda',
        },
        otherProjects: {
            heading: 'Otros proyectos',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Encuentra Postdot',
        },
        onNetwork: label => `Postdot en ${label}`,
        bottom: {
            openSource: 'Código abierto',
            legalNotice: 'Aviso legal',
            privacy: 'Privacidad',
            cookieSettings: 'Configuración de cookies',
        },
    },
    hero: {
        titleFirst: 'Publicación social.',
        titleSecond: 'Para ti y para tus agentes.',
        intro: 'Escribe tu próxima publicación o deja que un agente la prepare. Revisa el contenido, adapta cada destino y gestiona lo que se publica.',
        primaryCta: 'Autohospeda Postdot',
        secondaryCta: 'Explorar la documentación',
        releaseSuffix: 'Una imagen Docker para Linux AMD64 y ARM64.',
        releasePillAria: (version, released) =>
            `Notas de versión de Postdot ${version}${released ? `, publicado el ${released}` : ''}`,
        channelsAria: 'Canales compatibles',
        channelsMore: '+20 más',
        newIn: version => `Novedades de la v${version}`,
    },
    steps: {
        heading: 'Empieza con Postdot.',
        items: [
            {
                title: 'Instalar',
                summary:
                    'Una imagen Docker. Tus publicaciones y medios permanecen en un volumen del que haces copia.',
            },
            {
                title: 'Conectar canales',
                summary: 'Veintiséis redes integradas, más canales manuales y HTTP personalizados.',
            },
            {
                title: 'Escribir y programar',
                summary:
                    'Adapta texto, medios y hora para cada canal y sigue el calendario y la cola.',
            },
            {
                title: 'Deja que los agentes redacten',
                summary: 'Da a tu agente una clave limitada para preparar borradores que revises.',
            },
        ],
    },
    agent: {
        heading: 'Trae a tu agente.',
        description: 'Conecta tu agente y elige para qué proyectos puede preparar borradores.',
        linkLabel: 'Conecta tu agente',
        logosAria: 'Agentes que puedes conectar',
        more: 'y otros',
        ask: 'Prepara la publicación del viernes con nuestro artículo sobre las mareas.',
        answer: 'Listo. El borrador espera tu revisión.',
    },
    product: {
        ariaLabel: 'Explora tres vistas de Postdot Studio',
        exampleSuffix: ', con un proyecto de ejemplo',
        darkExampleSuffix: ', en modo oscuro, con un proyecto de ejemplo',
        tabs: {
            label: 'Vistas de Studio',
            compose: 'Redactar',
            queue: 'Cola',
            calendar: 'Calendario',
        },
        views: {
            compose: {
                label: 'Prepara tu próxima publicación.',
                description: 'Prepara una publicación. Adapta cada destino.',
                alt: 'Postdot Studio redacta una publicación con vistas previas por destino',
            },
            queue: {
                label: 'Sabe qué va a salir.',
                description: 'Sigue lo que está listo, programado o necesita atención.',
                alt: 'Cola de publicación de Postdot con estados de destino y horarios programados',
            },
            calendar: {
                label: 'Haz hueco para lo que viene.',
                description: 'Consulta tus publicaciones en la semana que viene.',
                alt: 'Calendario de publicación de Postdot con el programa de difusión',
            },
        },
    },
    usage: {
        heading: 'Conecta tus herramientas.',
        intro: 'Usa la CLI, la API, MCP o n8n para trabajar con las mismas publicaciones que en Studio.',
        available: 'Disponible',
        future: 'Futuro',
        studio: {
            description: 'Escribe, revisa y programa desde tu navegador.',
            indexLabel: 'Para la práctica.',
            alt: 'Postdot Studio: redacción de una publicación con una vista previa de X',
        },
        mcp: {
            description: 'Conecta tu agente a tu instalación.',
            prompt: 'Prepara las publicaciones de la próxima semana.',
        },
        n8n: {
            description: 'Crea borradores desde tus flujos de trabajo.',
            medium: 'Integración de flujos de trabajo',
        },
        cli: {
            description: 'Gestiona publicaciones desde scripts y agentes.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Repetir la animación de la terminal',
            terminalAria: 'Terminal ilustrativa con un extracto de la ayuda de la CLI',
            readyAria: 'Terminal ilustrativa con un extracto de la ayuda de la CLI',
            inputLabel: 'Terminal ilustrativa con un extracto de la ayuda de la CLI',
        },
        skills: {
            title: 'Habilidades para agentes',
            description: 'Instrucciones de instalación y publicación.',
            review: 'Revisar',
            schedule: 'Programar',
            publishFirst: 'Publica',
            publishSecond: 'con Postdot.',
        },
        mobile: {
            title: 'Móvil',
            description: 'Lleva tu espacio de trabajo contigo.',
        },
        note: {
            mobilePlanned: 'El cliente móvil está previsto.',
        },
    },
    capabilities: {
        heading: 'Espacio para cada proyecto.',
        intro: 'Tu contenido, tus medios y tus colaboradores, cada uno en su sitio.',
        projects: {
            titleFirst: 'Proyectos separados.',
            titleSecond: 'Personas reunidas.',
            text: 'Un espacio de trabajo agrupa a tu equipo y tus proyectos. Cada proyecto guarda sus publicaciones, canales y medios, con el acceso que tú controlas.',
        },
        media: {
            titleFirst: 'Tus medios.',
            titleSecond: 'Listos para la próxima publicación.',
            text: 'Guarda imágenes y videos en tu biblioteca. Usa el almacenamiento local o conecta tu depósito compatible con S3.',
        },
        channels: {
            titleFirst: 'Canales integrados.',
            titleSecond: 'Opciones personalizadas también.',
            caption: 'Conectados, manuales o personalizados.',
        },
        expression: {
            title: 'A tu manera.',
            yourWords: 'Tus palabras,',
            yourWay: 'a tu modo.',
            caption: 'Texto, emojis y medios. Las herramientas se adaptan a la red.',
        },
        languages: {
            ariaLabel:
                'Disponible en 21 idiomas. El árabe, el persa y el urdu se leen de derecha a izquierda',
            caption: '21 idiomas. El árabe, el persa y el urdu se leen de derecha a izquierda.',
        },
    },
    faq: {
        heading: 'Preguntas frecuentes.',
        items: [
            {
                question: '¿Qué destinos puedo conectar?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr y Micropub, además de destinos manuales y HTTP personalizados. Consulta las guías de conexión para ver el contenido compatible y los requisitos de las cuentas.',
            },
            {
                question: '¿Necesito cuentas de desarrollador para las redes?',
                answer: 'Algunas plataformas exigen tu propia aplicación de desarrollador o tus propias credenciales de API. Sus reglas de acceso y sus tarifas se aplican a tu instalación. Las guías de conexión explican la configuración de cada red.',
            },
            {
                question: '¿Puede cada red tener un contenido distinto?',
                answer: 'Sí. Da a cada canal su propio texto, medios y horario. Puedes adaptar la versión de un canal de forma independiente de la publicación original y de cualquier versión ya publicada.',
            },
            {
                question: '¿Puedo usar Postdot sin un agente?',
                answer: 'Sí. Escribe, revisa y programa tus publicaciones en Studio. Si quieres ayuda con los borradores, pide a un administrador que active Assistant con un modelo hospedado o local. También puedes conectar tu propio agente mediante MCP, la CLI o la API.',
            },
            {
                question: '¿Un borrador creado por un agente se publica automáticamente?',
                answer: 'Un borrador sin programar permanece en tu cola para revisión. La programación y la entrega requieren acciones y permisos separados. Una clave de API solo para borradores permite a un agente preparar contenido sin permiso para publicarlo.',
            },
            {
                question: '¿Cómo inicia sesión la gente?',
                answer: 'Con una contraseña, más un código de una aplicación de autenticación si activas la autenticación en dos pasos, o con una clave de acceso. Un administrador puede exigir el segundo factor para todos y conectar tu propio proveedor de identidad, como Authentik o Keycloak, desde Studio sin editar el despliegue. Las personas se unen por invitación, salvo que el administrador active las cuentas automáticas con inicio de sesión único.',
            },
            {
                question: '¿Puedo cambiar más tarde la base de datos o el almacenamiento?',
                answer: 'Sí. La imagen incluye herramientas para transferir una instalación entre SQLite y PostgreSQL, y los medios entre el almacenamiento local y el compatible con S3. Detén los servidores y sigue la guía de transferencia: cambiar un ajuste por sí solo no mueve los datos existentes.',
            },
            {
                question: '¿Qué hago si algo deja de funcionar?',
                answer: 'Si administras Postdot, abre Diagnostics en Studio para comprobar la base de datos, el almacenamiento, el correo, el proveedor de acceso y las plataformas, y ver qué falló recientemente. Puedes adjuntar a tu informe un reporte sin secretos ni contenido. Para recoger trazas y registros, acepta enviarlos a tu colector de OpenTelemetry.',
            },
            {
                question: '¿Cómo actualizo y respaldo mi instalación?',
                answer: 'Lee las notas de la versión antes de actualizar. Respalda tu base de datos, tus medios y los secretos de despliegue. Las guías de instalación y operaciones cubren los pasos para cada configuración de almacenamiento.',
            },
        ],
    },
    closing: {
        heading: 'Ejecuta Postdot en tu propio servidor.',
        text: 'Una imagen Docker, con SQLite o PostgreSQL y tus medios en un volumen que respaldas. La CLI, la API y MCP están listos para tus agentes.',
        agentLabel: 'O déjaselo a tu agente',
        copy: 'Copiar',
        copied: 'Copiado',
    },
}

export default copy
