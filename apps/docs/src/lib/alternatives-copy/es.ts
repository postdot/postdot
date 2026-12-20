import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: [
        'Planificación y colaboración',
        'Conexiones y automatización',
        'Propiedad y operación',
    ],
    dimensions: {
        organization: 'Proyectos y espacios de trabajo',
        sharing: 'Compartir un destino',
        manual: 'Destinos manuales',
        people: 'Usuarios y permisos',
        review: 'Revisión y aprobación',
        networks: 'Redes y formatos',
        languages: 'Idiomas de la interfaz',
        agents: 'Agentes y API',
        n8n: 'Integración con n8n',
        insights: 'Analítica y participación',
        model: 'Modelo de software y comercial',
        hosting: 'Despliegue',
    },
    postdotTexts: {
        organization: 'Espacios de trabajo con proyectos, grupos y acceso limitado por proyecto.',
        sharing:
            'Un canal y una conexión reutilizados entre proyectos, con cadencia compartida y horarios ocupados.',
        manual: 'Prepare, programe y registre las publicaciones que entrega usted mismo.',
        people: 'Propietario, administrador o miembro del espacio; propietario, editor o espectador del proyecto; grupos e invitaciones.',
        review: 'Revisión de borradores en Studio, programación explícita y publicación controlada por permisos.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook e Instagram; los formatos varían según el proveedor.',
        languages:
            '21 idiomas de interfaz en Studio, incluidos árabe, persa y urdu en diseños de derecha a izquierda.',
        agents: 'CLI, API HTTP, MCP y habilidades de agente instalables.',
        n8n: 'Nodo comunitario para n8n autoalojado: listar proyectos y canales, crear borradores de texto y leer publicaciones.',
        insights:
            'Observaciones guardadas de proveedores para Bluesky, Mastodon y DEV.to; conversaciones de Bluesky y Mastodon.',
        model: 'Aplicación AGPL-3.0-only, sin edición de funciones de pago ni licencia por puesto.',
        hosting:
            'Un solo servicio de aplicación. SQLite o PostgreSQL; medios locales o compatibles con S3, elegidos de forma independiente.',
    },
    alternatives: {
        postiz: {
            angle: 'Planificar proyectos separados en torno a los mismos destinos',
            summary:
                'Compare el acceso a proyectos, la reutilización de canales, la publicación manual, los informes y la automatización entre dos programadores de código abierto.',
            postdotFit: [
                'Reutilice un destino entre varios proyectos sin duplicar su conexión.',
                'Planifique envíos manuales junto a publicaciones automatizadas.',
                'Dé acceso limitado a los colaboradores y use Studio en inglés, francés, español, alemán o italiano.',
            ],
            otherFit: [
                'Publique en un catálogo de redes más amplio, incluidos YouTube, TikTok y Pinterest.',
                'Use enlaces de vista previa para clientes y analítica de cuenta más amplia.',
                'Elija un servicio Cloud gestionado en lugar de operar una instalación.',
            ],
            values: {
                organization: ['Organizaciones con canales organizados en grupos de clientes.'],
                sharing: ['Cada canal pertenece como máximo a un grupo de clientes.'],
                manual: ['Sin confirmar.'],
                people: [
                    'Roles User, Admin y Super Admin. Las instalaciones autoalojadas incluyen miembros del equipo.',
                ],
                review: [
                    'Enlaces públicos de vista previa con comentarios. La programación sigue siendo una acción separada; la aprobación no es un estado bloqueante.',
                ],
                networks: [
                    'Documenta 34 destinos, incluidos vídeo, redes sociales, comunidades y plataformas de publicación.',
                ],
                languages: [
                    'Inglés, francés, español, alemán y otros idiomas en la configuración de locale activa.',
                ],
                agents: ['CLI, API REST y MCP, con guías de configuración para agentes.'],
                n8n: ['Nodo comunitario para programar publicaciones desde flujos de n8n.'],
                insights: [
                    'Analítica por cuenta y por publicación para redes y tipos de cuenta compatibles.',
                ],
                model: ['Aplicación autoalojada AGPL y planes Cloud de pago.'],
                hosting: [
                    'El autoalojamiento usa PostgreSQL, Redis y Temporal; Cloud también está disponible.',
                ],
            },
        },
        mixpost: {
            angle: 'Espacios de trabajo, idiomas e integraciones en la aplicación gratuita',
            summary:
                'Vea qué capacidades pertenecen a Mixpost Lite, cuáles requieren Pro, y cómo trata Postdot equipos, proveedores e integraciones.',
            postdotFit: [
                'Use las nueve conexiones de proveedores documentadas en la misma aplicación gratuita.',
                'Mantenga juntos proyectos, destinos compartidos y canales manuales.',
                'Use cuatro idiomas de Studio y acceso CLI, API y MCP sin comprar una edición de funciones.',
            ],
            otherFit: [
                'Use los flujos de aprobación de Pro, la bandeja de participación e informes avanzados.',
                'Trabaje con su catálogo más amplio de proveedores e idiomas de interfaz de pago.',
                'Elija su soporte comercial, servicio Cloud o funciones Enterprise SaaS.',
            ],
            values: {
                organization: [
                    'Funciones esenciales de programación y gestión de medios.',
                    'Espacios de trabajo multiinquilino para clientes y marcas.',
                ],
                sharing: [
                    'Sin confirmar.',
                    'Espacios de trabajo aislados; la reutilización de canales entre proyectos no está confirmada.',
                ],
                manual: ['Sin confirmar.', 'Sin confirmar.'],
                people: [
                    'La página de precios sitúa la colaboración en equipo en Pro.',
                    'Usuarios, roles y permisos de aprobación por espacio de trabajo.',
                ],
                review: [
                    'El flujo de aprobación figura en Pro.',
                    'Flujos de aprobación con comentarios de revisión e historial de actividad.',
                ],
                networks: [
                    'Páginas de Facebook, X y Mastodon.',
                    'Catálogo más amplio incluidos Instagram, LinkedIn, YouTube, TikTok y Pinterest.',
                ],
                languages: [
                    'La interfaz multilingüe figura en Pro.',
                    'Varios idiomas de interfaz, incluidos inglés, francés, español y alemán; preferencia por usuario.',
                ],
                agents: [
                    'La guía de agentes excluye explícitamente el acceso de agentes en Lite.',
                    'MCP, CLI y API REST incluidos en Pro autoalojado.',
                ],
                n8n: [
                    'Sin confirmar.',
                    'La documentación de la API incluye un nodo comunitario de n8n.',
                ],
                insights: ['Analítica básica.', 'Analítica avanzada y bandeja de participación.'],
                model: [
                    'Repositorio público Lite gratuito con licencia MIT.',
                    'Licencia comercial única; un año de actualizaciones y uso perpetuo de la versión comprada.',
                ],
                hosting: [
                    'Autoalojado: Docker, instalación PHP o aplicación Laravel existente.',
                    'Aplicación comercial autoalojada; hay una oferta Cloud separada disponible.',
                ],
            },
        },
        postfast: {
            angle: 'Su propio espacio de publicación o un servicio gestionado',
            summary:
                'Compare la organización de proyectos, las aprobaciones de equipo, el acceso de agentes, n8n y los límites de cuenta con el producto alojado en postfa.st.',
            postdotFit: [
                'Opere la aplicación y elija cómo almacenar sus datos y medios.',
                'Reutilice canales entre proyectos e incluya destinos manuales en el plan.',
                'Gestione espacios de trabajo, personas y roles de proyecto sin puestos ni niveles de cuenta de software.',
            ],
            otherFit: [
                'Empiece con un servicio gestionado y conexiones de plataformas preconfiguradas.',
                'Exija un estado Aprobado antes de publicar, con permisos de equipo ajustables.',
                'Use un nodo de n8n verificado con operaciones de publicación, medios y analítica.',
            ],
            values: {
                organization: [
                    'Espacios de trabajo aislados para cuentas, calendarios, contenido y miembros.',
                ],
                sharing: ['Cada espacio de trabajo tiene sus propias cuentas y contenido.'],
                manual: ['Sin confirmar.'],
                people: [
                    'Roles Admin, Editor y Client con permisos por usuario; los revisores invitados ocupan puestos de usuario en su espacio.',
                ],
                review: [
                    'Solo publican las entradas en estado Aprobado. La barrera se aplica a entradas creadas por personas o integraciones.',
                ],
                networks: [
                    'Anuncia 11 redes, incluidas YouTube, TikTok, Pinterest, Threads y Google Business Profile.',
                ],
                languages: ['Sin confirmar.'],
                agents: ['API REST, MCP y conectores alojados para clientes de IA.'],
                n8n: [
                    'Nodo verificado para n8n Cloud y n8n autoalojado, incluidos publicación, analítica y URL de subida de medios.',
                ],
                insights: [
                    'Analítica y bandeja social; el alcance depende del plan y la plataforma.',
                ],
                model: [
                    'Planes de suscripción alojados con asignaciones de cuentas, espacios, usuarios y colas.',
                ],
                hosting: [
                    'Servicio PostFast gestionado; el operador no despliega la aplicación de publicación.',
                ],
            },
        },
    },
}

export default texts
