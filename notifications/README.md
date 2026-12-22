# Phone reminders: setup (about 10 minutes, once)

Do this after the January version is live. Use the **same Google account that owns the Firebase project**.

1. Firebase console → Firestore → Rules: paste `firestore.rules`, then **Publish**.
2. Open https://script.google.com → **New project**. Name it "RP Summit reminders".
3. Delete the code there and paste everything from `Code.gs`.
4. Project Settings (gear) → tick **Show "appsscript.json" manifest file in editor**. Open `appsscript.json` in the editor, replace it with the file here, and save.
5. Choose the function **setup** and press **Run**. Google asks for permission and says the app isn't verified, because it is your own script: **Advanced → Go to RP Summit reminders → Allow**.
6. The log should say "Ready". Open the game app on your phone and tap **Turn on reminders**.
7. Choose **testNewestPhone** and press **Run**. The phone should get "Reminders work on this phone."

Afterwards: pause and check reminders in the admin page → Phone reminders. To change the texts, edit `plan()` in `Code.gs`.
Don't delete the script project: its secret key belongs to the phones. With a new key, each phone gets reminders again only after the student next opens the app.
