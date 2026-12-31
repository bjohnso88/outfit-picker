# Bring in your iPhone calendar

A daily iPhone Shortcut sends today's event times and names to the app, so your outfits match your plans without typing them in.
Event names are saved in the app until the next day. They are never sent to Claude.

## 1. Make a key

In the app, open **Settings**, then **Calendar**, and tap **Make a calendar key**. Copy it now, since it's only shown once.
The key can only replace today's imported plans. It can't read anything.

## 2. Build the Shortcut

In the Shortcuts app, open **Automation** and make a new one for **Time of Day**. Choose a time before your morning notification, **Daily**, and **Run Immediately**. Then add these actions:

1. **Find Calendar Events**, with the filter **Start Date is today**. Add a filter for **Calendar** if you want to leave some out.
2. **Repeat with Each**, using those events. Inside it, add a **Text** action holding:
   - **Repeat Item**, set to **Start Date**, with a custom date format of `HH:mm`
   - a space
   - **Repeat Item**, set to **Title**
3. After the repeat, **Combine Text**: the **Repeat Results**, joined with **New Lines**.
4. **Get Contents of URL**:
   - URL: `https://outfitpicker.bixjohnson.com/api/calendar`
   - Method: **POST**
   - Headers: `Authorization` set to `Bearer ` followed by your key
   - Request body: **JSON**, with one **Text** field named `events` set to the **Combined Text**

Run it once by hand. The reply should look like `{"added":3}`, and the plans should appear on Today.

## Good to know

- If today's outfit was already picked and you haven't changed it, new plans pick it again.
- Each run replaces the plans from the last run. Plans you type in yourself are left alone.
- If you remove an imported plan in the app, the next run brings it back.
- Events that start at midnight count as all day.
- To stop, tap **Disconnect** in Settings and delete the automation. "Sign out everywhere" also turns off the key.
