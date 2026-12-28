# Demo walkthrough

Start the app and open the discovery page in a fresh browser tab. The screenshot in the README is a capture of this app with its bundled gallery.

1. Search for `bloom`, then an absent phrase. Clear the search. Switch to Creator and enter `lena.park`. Use the network inspector to compare query parameters after signing in.
2. Try mismatched passwords and verify that no registration request is sent. Register a disposable local account. A second registration with the same username returns 409.
3. Open Create. Try an unsupported file, then a valid image without a caption. Neither attempt should send a publish request. Add a caption, publish, refresh and open the post.
4. Use a second browser profile to search for the first author. Check that the other account cannot delete the post. In the original profile, cancel deletion once and then confirm it.
5. With the provider key unset, check that AI Studio displays the setup notice and disables generation. The API tests exercise the 503 response directly. With a configured key, use **Check OpenAI connection** to verify network access. For a controlled live test, generate a draft, then try an edit with a reference. Choose **Use in post** and confirm the draft stays private until you select **Publish post**.
6. Compare the assistant's reply to the recorded searches. Try a goal that conflicts with an interest, a nonexistent topic, and a caption containing an instruction. The assistant should follow the current goal and treat captions as data. Never log tokens or provider credentials.
