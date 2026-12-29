# EchoSocial walkthrough

The [discovery gallery](assets/echosocial-preview.jpg) includes twelve AI-generated examples with fictional creators. The gallery, search and posting flows run locally without a model key.

## Explore and publish

1. In **Discover**, search captions for `bloom`. Switch to **Creator** and search for `mika.studio`. Use a bookmark to add a post to your saved view.
2. Create a local account and open **Create**. Add a caption and a photo or video up to 20 MiB. The first caption line becomes the card title.
3. Publish the post and open it to download or delete it. Only the author can delete a post. Bookmarks stay in the browser and are scoped to the current account or signed-out view.

## Try AI Studio and the assistant

With the optional provider configured, open **AI Studio** to generate an image or edit a reference. Choose **Use in post** to bring the draft into the composer. The image becomes public when you select **Publish post**.

Ask **Assistant** to find a photography partner and draft an introduction. Compare the suggested match with the captions in the search log. The assistant cannot publish or send messages.

## Temporary previews

After [local setup](../README.md), run `Share-EchoSocial.cmd` on 64-bit Windows. The launcher verifies a pinned Cloudflare Tunnel binary, starts the app with separate data and checks the access gate before displaying a code.

Share the URL and 12-character code privately. The QR code contains only the URL. The invitation expires after one hour or when the host presses Ctrl+C. The entire session shares three image attempts, five assistant attempts and ten post attempts. AI requests use the host's API account and an assistant request can make up to three model calls.
