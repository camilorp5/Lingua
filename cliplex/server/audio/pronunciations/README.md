# Audios de pronunciación

Cuando la persona pide escuchar una palabra, la app busca aquí primero un audio grabado. Si no lo encuentra, usa la voz del navegador como hasta ahora.

```text
pronunciations/
├── en/   inglés
├── es/   español
├── pt/   portugués de Brasil
├── it/   italiano
└── de/   alemán
```

## Cómo añadir un audio

Guarda un archivo por palabra en la carpeta del idioma. El nombre del archivo, sin la extensión, debe ser la palabra:

```text
pt/saudade.mp3
pt/acuar.mp3
pt/bom dia.mp3      ← expresiones: con espacio, "bom_dia.mp3" o "bom-dia.mp3"
en/wardrobe.ogg
es/pingüino.wav
```

- **Formatos:** `.mp3` (recomendado), `.m4a`, `.aac`, `.ogg`, `.oga`, `.opus`, `.wav`, `.webm`.
- **Mayúsculas:** no importan. `Saudade.mp3` sirve para "saudade".
- **Tildes:** se respetan. `avó.mp3` y `avô.mp3` son palabras distintas.
- **Varios formatos de la misma palabra:** se usa el primero de la lista de formatos.
- **Sin reiniciar:** los audios nuevos se detectan solos, sin reiniciar el servidor.

Para ver qué palabras tienen audio en un idioma, abre `GET /api/pronunciations/<idioma>` (por ejemplo `/api/pronunciations/pt`).

Si quieres guardar los audios en otro lugar, por ejemplo en un disco persistente de Render, define `PRONUNCIATIONS_DIR` con la ruta de una carpeta que tenga la misma estructura por idioma.
