# Pictures you attach in chat

When you attach a picture, Ultron now actually sends it to a model that can see it.

## What was wrong

On the cloud ("Auto") path the picture was never sent. The request builder added a note for other kinds of file but skipped pictures,
and the provider adapters had no way to carry one. The model got only your words, with no hint that a picture existed. (Local
on-device models with a vision projector were not affected.)

## How it works now

- The latest message from you carries its pictures (up to 4 per message; PNG, JPEG, WebP or GIF; about 1 MB each). Earlier pictures in
  the chat are mentioned by name but not sent again.
- Only models that can see pictures receive them. The free catalogue marks 9 of them: five Gemini models, Groq's Llama 4 Scout,
  NVIDIA's Llama 4 Maverick, one OpenRouter model and Zhipu's GLM-4.6V. When a picture is attached, Auto tries those first.
- A model that cannot see pictures never receives the picture bytes. It is told a picture was attached and not sent, so it says that
  instead of guessing what it shows.
- You need a key for at least one of those providers for Auto to be able to read pictures. Otherwise Ultron will tell you it cannot see
  the picture.

## Formats

OpenAI-compatible providers get an image part after the text; Gemini gets inline data. Only real raster pictures held as base64 are
accepted: SVG, HTML and web addresses are never treated as pictures.

## Not verified

The request formats are standard for these providers and covered by tests, but they have not been tried against each provider live.
