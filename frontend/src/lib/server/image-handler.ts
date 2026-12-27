import { Buffer } from 'node:buffer'
import { RequestError, authorization, authorizeAI, failure, json, openAI, readBody } from './ai-http'

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const sizes = new Set(['1024x1024', '1536x1024', '1024x1536'])
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

async function validateReference(file: File) {
  if (!file.size || file.size > MAX_IMAGE_BYTES) {
    throw new RequestError(413, 'Select a nonempty image up to 10 MB.')
  }
  const bytes = Buffer.from(await file.slice(0, 12).arrayBuffer())
  const png = file.type === 'image/png' && bytes.subarray(0, 8).equals(pngHeader)
  const jpeg = file.type === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
  const webp = file.type === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.toString('ascii', 8, 12) === 'WEBP'
  if (!png && !jpeg && !webp) throw new RequestError(400, 'Select a PNG, JPEG, or WebP image.')
}

async function readImageForm(request: Request) {
  const contentType = request.headers.get('content-type') ?? ''
  if (!/^multipart\/form-data;/i.test(contentType)) {
    throw new RequestError(415, 'Send the prompt and reference image as form data.')
  }
  const body = await readBody(request, MAX_IMAGE_BYTES + 64 * 1024)
  const form = await new Response(body, { headers: { 'Content-Type': contentType } })
    .formData().catch(() => { throw new RequestError(400, 'Could not read the image upload.') })
  const prompt = form.get('prompt')
  const size = form.get('size') ?? '1024x1024'
  const image = form.get('image')
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000) {
    throw new RequestError(400, 'Describe your image in 1 to 4,000 characters.')
  }
  if (typeof size !== 'string' || !sizes.has(size)) {
    throw new RequestError(400, 'Choose square, landscape, or portrait dimensions.')
  }
  if (typeof image === 'string' || form.getAll('image').length > 1) {
    throw new RequestError(400, 'Select a single reference image.')
  }
  if (image) await validateReference(image)
  return { prompt: prompt.trim(), image, size }
}

export async function handleImageRequest(request: Request) {
  try {
    const auth = authorization(request)
    const { prompt, image, size } = await readImageForm(request)
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(195_000)])
    const key = await authorizeAI('image', auth, signal)
    const model = process.env.OPENAI_IMAGE_MODEL?.trim() || 'gpt-image-2'
    const params = { model, prompt, size, quality: 'medium', n: 1, output_format: 'png' }
    let payload: typeof params | FormData = params
    if (image) {
      const edit = new FormData()
      for (const [name, value] of Object.entries(params)) edit.set(name, String(value))
      edit.set('image', image, `reference.${image.type.split('/')[1]}`)
      payload = edit
    }
    const endpoint = image ? 'images/edits' : 'images/generations'
    const output = await openAI(endpoint, key, payload, signal) as { data?: { b64_json?: unknown }[] }
    const encoded = output?.data?.[0]?.b64_json
    if (typeof encoded !== 'string' || encoded.length > 4 * Math.ceil(MAX_IMAGE_BYTES / 3)
      || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)
      || !Buffer.from(encoded.slice(0, 12), 'base64').subarray(0, 8).equals(pngHeader)) {
      throw new RequestError(502, 'No usable image was returned. Please try again.')
    }
    return json({ image: `data:image/png;base64,${encoded}`, model })
  } catch (error) {
    return failure(error)
  }
}
