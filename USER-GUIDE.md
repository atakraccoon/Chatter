# Use Chatter

Chatter lets a signed-in CloudTAK user join MeshRelay voice while CloudTAK is
open. Your administrator must first install Chatter and configure at least one
sign-in option. A MeshRelay guest event still requires you to sign in to
CloudTAK; it only avoids a separate MeshRelay account for that event.

## Sign in and connect

1. Sign in to CloudTAK on the web or in the stock mobile app. Under **Settings
   → Plugins**, enable Chatter and restart if prompted.
2. Open **Chatter** from the CloudTAK menu. Check the connection and microphone
   status at the top of the panel.
3. If asked, enter your callsign. Otherwise Chatter uses your CloudTAK callsign.
4. Choose an option provided by your administrator:
   - **MeshRelay account sign-in:** enter your MeshRelay agency, username, and
     password, then select **Sign in and connect**.
   - **Join a guest event:** select the event and select **Join event**.
   - **Saved MeshRelay account:** select **Connect to voice** to reconnect on
     this device when that option is shown.
5. Select **Enable microphone and speaker** and grant microphone access if the
   browser or operating system asks. Choose your voice channel in **Voice
   channel**. Your current channel is also shown beside the PTT control.

If you do not see an expected option, use **Reload connection options** or ask
your CloudTAK administrator. Organization/Authentik sign-in is not offered in
this beta.

## Talk and listen

With both participants on the same permitted channel, wait until it is clear,
then use **Hold to talk**. Release the control when you finish. The panel also
shows when it is requesting the channel, transmitting, receiving, or when a
request is denied or queued. The floating PTT control on the map provides
another way to talk.

Under **PTT controls** you can choose a map-button position and either **Press
and hold** or **Tap to toggle**. In toggle mode, tap again to stop transmitting.
On a device with a keyboard, you can also choose a keyboard shortcut. These
controls do not establish support for Bluetooth hardware PTT buttons or phone
volume keys.

## Audio and privacy

The status at the top of Chatter reports **Voice connected** or **Voice
disconnected** and whether Chatter's microphone is on. Microphone access is
separate from a voice connection: after some interruptions Chatter can show
that it is disconnected while its microphone remains on. A password-only
account session without a saved device stops the microphone and asks you to
sign in again if its connection ends. Use **Turn off
microphone** to stop Chatter's microphone access, or sign out when finished.

In **Audio settings**, select an available microphone or output after enabling
audio. Some browsers and mobile apps do not expose output selection; in that
case, use the phone or computer's system audio settings. Device choices can
change when headphones or Bluetooth audio devices connect.

Keep CloudTAK open for voice use. When Chatter moves to the background it
releases PTT, but the microphone permission may remain active and the browser
or operating system may suspend audio. Reliable background or screen-off
listening has not been established for the stock apps.

## Leave or sign out

At the bottom of the panel select **Sign out of Chatter**, or **Leave guest
event** for a guest session. This stops the current Chatter audio session.
Leaving a guest event can leave a separately saved MeshRelay account available
for later. For a saved account, **Forget saved device** removes the saved
Chatter device on that browser or app. These controls do not sign you out of
CloudTAK itself.

See [Troubleshooting](TROUBLESHOOTING.md) if sign-in, permissions, channels,
PTT, or audio do not work.
