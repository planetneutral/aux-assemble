# Aux Assemble

Make playlists with friends, whatever music app each of you uses. A single web page: no accounts, no ads, no tracking.

- **Crews** are any group of friends. **Mixes** are their playlists.
- Everyone opens songs in their own music app. The page never touches anyone's music account.
- Crews are encrypted on the phone and passed along by public Nostr relays, which can't read them. The key is in the crew link.
- Song search uses Apple's public search, with MusicBrainz as a backup. Clips are provided courtesy of iTunes.

## Build and test

```
npm install
npm run build          # writes dist/
npm test               # sync rules
node test/phones.mjs   # three pretend phones (set CHROME to a Chromium path)
```

The live page is served from `docs/`: after a build, copy `index.html`, the manifest and the icons there.

## Versions

### 0.3.0 (in testing, not live yet)
- **New:** song search shows the album and year.
- **Changed:** the best known version comes first, and each recording shows once.
- **Fixed:** song search on iPhone uses the main song list.

### 0.2.1
- **New:** nothing.
- **Changed:** the app is now called Aux Assemble.
- **Fixed:** nothing.

### 0.2.0
- **New:** reminder to keep crews safe, home screen app, what's new since you last looked, songs to take out, bringing back a deleted mix, picking up where you left off after losing a phone.
- **Changed:** you start with one playlist to send a friend. Group chat messages no longer let people in.
- **Fixed:** grabbing songs said one tap. It takes a few.

### 0.1.0
- **New:** first build.
