// Both image endpoints share the same validation and request handler.
import { handleImageRequest } from '../../../../lib/server/image-handler'

export const runtime = 'nodejs'
export const maxDuration = 240
export const POST = handleImageRequest
