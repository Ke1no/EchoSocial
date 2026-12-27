// Lesson 42 uses both paths. Keep one validator and one shared implementation.
import { handleImageRequest } from '../../../../lib/server/image-handler'

export const runtime = 'nodejs'
export const maxDuration = 240
export const POST = handleImageRequest
