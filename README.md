# UltraCommander

**Gestor de archivos de doble panel para Windows.**
Construido sobre [WebDesktop](https://github.com/geomorillo/webdesktop), el framework de escritorio web para .NET creado por el mismo autor.

![Estado](https://img.shields.io/badge/estado-1.0-blue) ![.NET](https://img.shields.io/badge/.NET-9.0-purple) ![Licencia](https://img.shields.io/badge/licencia-MIT-green)

![UltraCommander con el tema oscuro](docs/ultracommander.png)

*Doble panel con pestañas, filtros por máscara, vista de columnas y barra de acciones adaptable.*

---

## Copyright

**UltraCommander** © 2026 **Manuel Jhobanny Morillo Ordoñez**.
Distribuido bajo la **Licencia MIT** (ver [LICENSE](LICENSE)).

Este proyecto usa **WebDesktop Core** © 2026 Manuel Jhobanny Morillo Ordoñez (MIT),
incluido en `lib/WebDesktop.Core`.

---

## Características

- **Doble panel** con pestañas, historial (atrás/adelante), navegación por ruta editable y filtros por máscara (`*.txt;*.cs`).
- **Listado de archivos** con nombre, extensión, tamaño, fecha y atributos; ordenación por columna y elementos ocultos resaltados.
- **Selección múltiple**: clic, Ctrl+clic, Shift+clic, Insert, Espacio, Ctrl+A.
- **Arrastrar y soltar** entre paneles o sobre una carpeta: misma unidad mueve, otra unidad copia; Ctrl fuerza copia y Mayús fuerza movimiento.
- **Arrastrar y soltar hacia otras ventanas**: arrastra los archivos desde un panel y suéltalos en el Explorador, en un editor o en cualquier otra aplicación, con copiar o mover según el destino.
- **Operaciones reales** sobre el sistema de archivos:
  - Copiar (F5) y mover (F6) con progreso, cancelación y detección de conflictos.
  - Nueva carpeta (F7), renombrar (Mayús+F6) y eliminar a la Papelera de reciclaje (F8).
  - Comprimir a ZIP (Alt+F5) y descomprimir (Alt+F9) con protección contra *zip-slip*.
- **Visor (F3)** para texto (con ajuste de línea), imágenes y volcado hexadecimal de binarios.
- **Editor (F4)** de texto con guardado UTF-8.
- **Búsqueda recursiva (Alt+F7)** por máscara con resultados navegables y cancelación.
- **Abrir con…** en el menú contextual de un archivo: lista los programas asociados del sistema (predeterminado, recomendados y usados) y permite escoger cualquier ejecutable.
- **Propiedades (Alt+Enter)**, abrir con la aplicación asociada y mostrar en el Explorador.
- **Configuración (Ctrl+,)** con tema claro u oscuro, rutas de inicio por panel, rutas favoritas en el menú de unidades, visibilidad de archivos ocultos y confirmación al eliminar.
- **Barra de acciones adaptable**: flechas para desplazar los botones cuando la ventana no tiene ancho suficiente.
- **Papelera** mediante `Microsoft.VisualBasic.FileIO` con opción de borrado permanente.
- **Atajos de teclado** clásicos de doble panel y barra de funciones inferior.
- **UI moderna**: temas claro y oscuro, tarjetas, acento índigo, botones redondeados, tipografía Segoe UI y microanimaciones.

## Addons

Los addons de UltraCommander son módulos JavaScript que se ejecutan con la API del
puente de **WebDesktop** y su propio modelo de extensiones.

Se cargan desde dos ubicaciones (los de usuario tienen prioridad):

| Origen | Ruta |
|---|---|
| Usuario | `%USERPROFILE%\.ultracommander\addons\` |
| Incluidos | `addons\` junto al ejecutable |

Addons incluidos: **Nuevo archivo**, **Huellas SHA-256** y **Herramientas rápidas**
(copiar rutas, abrir terminal y VS Code). Se gestionan desde el botón **Addons** de la cabecera.

### Formato

Cada addon es una carpeta con un `addon.json` y un `addon.js`:

```json
{
  "id": "mi-addon",
  "name": "Mi addon",
  "version": "1.0.0",
  "description": "Qué hace",
  "author": "Autor",
  "entry": "addon.js",
  "buttons": [
    { "id": "accion", "label": "Ejecutar", "icon": "★", "scope": "both" }
  ]
}
```

`scope` puede ser `toolbar` (solo cabecera) o `both` (cabecera y gestor de addons). El script debe exportar `activate(api)`
y devolver un objeto cuyas claves coincidan con los `id` de los botones:

```js
export function activate(api) {
  return {
    async accion(ctx) {
      const destino = ctx.selection.length ? ctx.selection : [ctx.focused];
      await api.call("app.clipboard", { text: destino.map((e) => e.fullPath).join("\r\n") });
      api.toast(`${destino.length} ruta(s) copiada(s).`);
    }
  };
}
```

El contexto (`ctx`) incluye `pane` (`side`, `path`), `selection` y `focused`.
La API disponible es: `call`, `toast`, `prompt`, `confirm`, `message`, `showText`,
`refresh`, `edit`, `view`, `properties` y `getPaneContext`.

Los addons reciben el mismo trato de copyright que el resto del proyecto: los incluidos
son © 2026 Manuel Jhobanny Morillo Ordoñez (MIT).

## Requisitos

- Windows 10 1809 o superior
- [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) (Evergreen)
- .NET 9 SDK (para compilar)

## Compilar y ejecutar

```bash
git clone <este-repositorio>
cd ultracommander
dotnet build UltraCommander.sln -c Release
dotnet run --project src/UltraCommander/UltraCommander.csproj
```

El ejecutable queda en:

```
src/UltraCommander/bin/Release/net9.0-windows/UltraCommander.exe
```

## Atajos principales

| Tecla | Acción | Tecla | Acción |
|---|---|---|---|
| Tab | Cambiar de panel | F3 | Ver |
| Enter | Abrir carpeta / archivo | F4 | Editar texto |
| Retroceso | Subir al directorio padre | F5 | Copiar al otro panel |
| Alt+← / Alt+→ | Atrás / Adelante | F6 | Mover al otro panel |
| Ctrl+T / Ctrl+W | Nueva / cerrar pestaña | F7 | Nueva carpeta |
| Ctrl+A / Ctrl+, | Seleccionar todo / Configuración | Mayús+F6 | Renombrar |
| Insert / Espacio | Marcar y avanzar | F8 | Eliminar |
| Alt+F1 / Alt+F2 | Elegir unidad (izq./der.) | Alt+F5 | Comprimir ZIP |
| F2 / Ctrl+R | Actualizar | Alt+F7 | Buscar |
| Alt+Enter | Propiedades | Alt+F9 | Descomprimir |

## Estructura

```
ultracommander/
├── UltraCommander.sln
├── lib/
│   └── WebDesktop.Core/          # Framework WebDesktop (MIT)
├── src/
│   └── UltraCommander/
│       ├── Program.cs            # Arranque y puente C# ↔ JS
│       ├── Services/
│       │   ├── FileSystemService.cs
│       │   ├── FileOperationService.cs
│       │   ├── AppService.cs
│       │   └── AddonService.cs
│       └── wwwroot/              # UI web (HTML/CSS/JS)
├── addons/                       # Addons incluidos (JSON + módulo ES)
├── LICENSE
└── README.md
```

## Licencia

MIT. Consulta [LICENSE](LICENSE) para el texto completo.
