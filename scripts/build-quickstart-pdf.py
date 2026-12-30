#!/usr/bin/env python3
"""Build the short printable guide from the current runtime version.

Requires ReportLab. Regenerate the PDF when changing its contents or the
release version, then visually inspect it.
"""
import json
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import (PageBreak, Paragraph, Preformatted,
                                SimpleDocTemplate, Spacer, Table, TableStyle)

ROOT = Path(__file__).resolve().parents[1]
VERSION = json.loads((ROOT / 'runtime/package.json').read_text())['version']
OUTPUT = ROOT / 'docs/Chatter-Quick-Start.pdf'

NAVY = colors.HexColor('#16253b')
BLUE = colors.HexColor('#285bbb')
INK = colors.HexColor('#253448')
MUTED = colors.HexColor('#5d6c7d')
PALE = colors.HexColor('#edf3fb')
AMBER = colors.HexColor('#fff4db')
LINE = colors.HexColor('#d8e1ed')
styles = {
    'eyebrow': ParagraphStyle('eyebrow', fontName='Helvetica-Bold', fontSize=8,
                              leading=11, textColor=BLUE, spaceAfter=6),
    'title': ParagraphStyle('title', fontName='Helvetica-Bold', fontSize=23,
                            leading=28, textColor=NAVY, spaceAfter=4),
    'subtitle': ParagraphStyle('subtitle', fontName='Helvetica', fontSize=9,
                               leading=13, textColor=MUTED, spaceAfter=12),
    'heading': ParagraphStyle('heading', fontName='Helvetica-Bold', fontSize=12,
                              leading=16, textColor=NAVY, spaceBefore=8, spaceAfter=5),
    'body': ParagraphStyle('body', fontName='Helvetica', fontSize=8.6,
                           leading=12.5, textColor=INK, spaceAfter=5),
    'small': ParagraphStyle('small', fontName='Helvetica', fontSize=8,
                            leading=11.5, textColor=INK, spaceAfter=4),
    'bullet': ParagraphStyle('bullet', fontName='Helvetica', fontSize=8.6,
                             leading=12.5, textColor=INK, leftIndent=13,
                             firstLineIndent=-10, spaceAfter=3),
    'code': ParagraphStyle('code', fontName='Courier', fontSize=7.6,
                           leading=10, textColor=NAVY),
    'table_head': ParagraphStyle('table_head', fontName='Helvetica-Bold', fontSize=8,
                                 leading=11, textColor=NAVY),
    'table_body': ParagraphStyle('table_body', fontName='Helvetica', fontSize=8,
                                 leading=11.5, textColor=INK),
    'tag': ParagraphStyle('tag', fontName='Helvetica-Bold', fontSize=7.4,
                          leading=11, textColor=BLUE, alignment=TA_CENTER),
}


def P(text, style='body'):
    return Paragraph(text, styles[style])


def bullet(text):
    return P('• ' + text, 'bullet')


def callout(text, background=PALE):
    box = Table([[P(text, 'small')]], colWidths=[7.1 * inch])
    box.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), background),
        ('BOX', (0, 0), (-1, -1), 0.5, LINE),
        ('LEFTPADDING', (0, 0), (-1, -1), 9),
        ('RIGHTPADDING', (0, 0), (-1, -1), 9),
        ('TOPPADDING', (0, 0), (-1, -1), 7),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]))
    return box


def code(text):
    box = Table([[Preformatted(text.strip('\n'), styles['code'])]], colWidths=[7.1 * inch])
    box.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#f3f6fa')),
        ('BOX', (0, 0), (-1, -1), 0.5, LINE),
        ('LEFTPADDING', (0, 0), (-1, -1), 9),
        ('RIGHTPADDING', (0, 0), (-1, -1), 9),
        ('TOPPADDING', (0, 0), (-1, -1), 6),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
    ]))
    return box


def footer(canvas, document):
    canvas.saveState()
    width, _ = letter
    canvas.setStrokeColor(LINE)
    canvas.line(0.7 * inch, 0.48 * inch, width - 0.7 * inch, 0.48 * inch)
    canvas.setFillColor(MUTED)
    canvas.setFont('Helvetica', 7)
    canvas.drawString(0.7 * inch, 0.30 * inch, f'Chatter {VERSION}  |  Beta quick start')
    canvas.drawRightString(width - 0.7 * inch, 0.30 * inch, str(document.page))
    canvas.restoreState()


def page_title(kicker, title, subtitle):
    return [P(kicker, 'eyebrow'), P(title, 'title'), P(subtitle, 'subtitle')]


def table(rows):
    data = [[P(a, 'table_head'), P(b, 'table_body')] for a, b in rows]
    result = Table(data, colWidths=[1.62 * inch, 5.48 * inch], hAlign='LEFT')
    result.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LINEBELOW', (0, 0), (-1, -2), 0.4, LINE),
        ('LEFTPADDING', (0, 0), (-1, -1), 5),
        ('RIGHTPADDING', (0, 0), (-1, -1), 7),
        ('TOPPADDING', (0, 0), (-1, -1), 5),
        ('BOTTOMPADDING', (0, 0), (-1, -1), 5),
    ]))
    return result


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    document = SimpleDocTemplate(str(OUTPUT), pagesize=letter, leftMargin=0.7 * inch,
                                 rightMargin=0.7 * inch, topMargin=0.55 * inch,
                                 bottomMargin=0.65 * inch, title='Chatter quick start',
                                 author='Camden Bell (ATAK Raccoon)')
    story = page_title('CHATTER / GET STARTED', 'Install the gateway',
                       f'Ubuntu + InfraTAK  |  {escape(VERSION)}  |  Beta; testing underway')
    story += [
        callout('<b>Before you begin:</b> CloudTAK, MeshRelayServer, Docker Compose and '
                'systemd Caddy should already work on the same host. You need a CloudTAK '
                'system administrator login, SSH with sudo, and the CloudTAK HTTPS host.'),
        P('1  Download and verify', 'heading'),
        P('From the matching GitHub release, download the guided ZIP and SHA256SUMS. '
          'Copy both to the VM. For example, on your computer replace the SSH username '
          'and host below with the ones you use:'),
        code(f'''scp ~/Downloads/chatter-guided-{VERSION}.zip ~/Downloads/SHA256SUMS \\
  ubuntu@YOUR_SSH_HOST:~/'''),
        P('If you need a jump host, replace the example usernames and addresses:', 'small'),
        code(f'''scp -J jumpuser@203.0.113.10 ~/Downloads/chatter-guided-{VERSION}.zip \\
  ~/Downloads/SHA256SUMS ubuntu@10.0.0.25:~/
ssh -J jumpuser@203.0.113.10 -L 5001:127.0.0.1:5001 ubuntu@10.0.0.25'''),
        P('The port forward is optional; omit -L if you do not need it.', 'small'),
        P('On the VM, compare the printed ZIP hash with the matching line in SHA256SUMS:', 'small'),
        code(f'''cd ~
CH_VERSION="{VERSION}"
CH_ZIP="chatter-guided-${{CH_VERSION}}.zip"
sha256sum "$CH_ZIP"
cat SHA256SUMS'''),
        P('Use the version you downloaded. A checksum checks that the files match; '
          'it does not authenticate a replaced file and checksum.', 'small'),
        P('2  Run the guided installer', 'heading'),
        code('''CH_DIR="$(mktemp -d "$HOME/chatter-installer.XXXXXX")"
python3 -m zipfile -e "$CH_ZIP" "$CH_DIR"
sudo python3 "$CH_DIR/chatter-guided-${CH_VERSION}/install.py"'''),
        P('Review the displayed network and new volume, then enter <b>y</b> to start. '
          'If you choose to configure Caddy, enter the CloudTAK hostname, review the '
          'route, and type <b>ADD ROUTE</b>. Otherwise arrange the route using the '
          'Caddy guide. For guest events, separately review and approve the MeshRelay '
          'guest WebSocket route when offered. The installer checks the gateway locally.'),
        callout('<b>Protect the data volume.</b> It contains configuration, guest links '
                'and a private key. Keep backups private. The installer does not rebuild '
                'CloudTAK or modify MeshRelayServer.'),
        PageBreak(),
    ]
    story += page_title('CHATTER / ADMINISTRATION', 'Configure and test',
                        'Upload the matching plugin, then set up the MeshRelay connection.')
    story += [
        P('3  Upload the plugin', 'heading'),
        P('Extract the guided ZIP on your computer. In CloudTAK <b>Admin &gt; Plugins</b>, '
          'upload the matching chatter-mobile-VERSION.tar.gz without extracting it. '
          'Enable Chatter on the administrator’s client under <b>Settings &gt; Plugins</b> '
          'so you can open its settings; restart if prompted.'),
        P('4  Set the administrator options', 'heading'),
        P('Open Chatter as a CloudTAK system administrator and expand '
          '<b>Administrator settings</b>. These settings apply to everyone using the gateway.'),
        table([
            ('MeshRelay host', 'Use the hostname in the MeshRelay dashboard URL, for example meshrelay.example.org. The gateway must reach it; container localhost is not the VM.'),
            ('UDP port', 'InfraTAK and MeshRelay default to UDP 5000. Use your server’s actual voice port if changed.'),
            ('Server fingerprint', 'In MeshRelay v4.22, open Users &gt; QR Code and copy Server key fingerprint (64 hex characters). Verify it with the server administrator. Do not share the QR code or private key.'),
            ('Callsign source', 'Choose the CloudTAK callsign or ask each user for a name. An optional label changes the prompt.'),
            ('Sign-in options', 'Enable account and/or guest events. In MeshRelay, open Guest Events &gt; + Create Event, choose Web browser guests, then copy the web link into Chatter with a display name.'),
        ]),
        P('Select <b>Save Chatter settings</b>. Each user still signs in to CloudTAK, '
          'including guest-event users. Organization/Authentik sign-in is hidden in this beta.', 'small'),
        callout('<b>Check your connection:</b> Saving settings confirms that they were '
                'stored. It does not confirm that MeshRelay sign-in or audio works.', AMBER),
        P('5  Enable Chatter in each client', 'heading'),
        P('In each user’s CloudTAK web or mobile client, enable Chatter under '
          '<b>Settings &gt; Plugins</b>; restart if prompted.'),
        P('6  Test two-way audio', 'heading'),
        P('Sign in to Chatter, select <b>Enable microphone and speaker</b>, allow '
          'permission, and choose a channel. From a second device on the same permitted '
          'channel, send audio in both directions. Release PTT and confirm transmission stops.'),
        PageBreak(),
    ]
    story += page_title('CHATTER / FIELD REFERENCE', 'Updates and help',
                        'Keep this page nearby when testing or updating the gateway.')
    story += [
        P('Update a guided installation', 'heading'),
        P('Back up the gateway data and keep the previous plugin archive. Download '
          'and verify the new guided ZIP, run its installer, and type <b>UPDATE</b> '
          'when offered. The installer copies and verifies data to a new volume, '
          'retains the old volume, and separately offers the guest Caddy route. Voice is '
          'briefly interrupted.'),
        P('In CloudTAK, back up any plugin settings, remove the old Chatter plugin '
          'record, upload the matching new archive, and enable it on each client. '
          'Removing the old record helps avoid a CloudTAK upload issue that can leave '
          'the old plugin code running.'),
        P('When something goes wrong', 'heading'),
        table([
            ('Installer stops', 'Check Docker, Compose, the CloudTAK network, available disk and the exact installer message. Do not delete volumes to clear an error.'),
            ('Local health fails', 'Inspect the guided gateway state and logs. Local health does not prove sign-in or audio.'),
            ('HTTPS route fails', 'If local health works but HTTPS returns 404 or 502, inspect the hostname and Caddy route; validate Caddy before reload.'),
            ('No sign-in option', 'Check CloudTAK plugin activation and the administrator settings. Guest users must still sign in to CloudTAK.'),
            ('Guest gets 302', 'A proxy login may intercept /ws/guest. Run the guided installer with --guest-route-only; see the Caddy and troubleshooting guides.'),
            ('No audio', 'Check microphone permission, device output, the same authorized channel, and PTT state. Test both directions on separate devices.'),
            ('Update interrupted', 'Rerun the installer and follow its RESTORE prompt. The prior volume is point-in-time data; retain both volumes for review.'),
        ]),
        P('Check the gateway and route on the VM. Replace YOUR_CLOUDTAK_HOST:', 'small'),
        code('''curl -i http://127.0.0.1:8782/healthz
curl -i https://YOUR_CLOUDTAK_HOST/chatter/healthz'''),
        Spacer(1, 5),
        callout('<b>Privacy:</b> Do not post passwords, access tokens, cookies, private '
                'keys, guest invitation links, or unredacted logs. Screen-off listening '
                'and Bluetooth hardware PTT are not established capabilities.'),
        Spacer(1, 6),
        P('Full installation, administration, user and troubleshooting guides: '
          '<link href="https://github.com/atakraccoon/Chatter" color="#285bbb">'
          'github.com/atakraccoon/Chatter</link> (start with the README).', 'small'),
    ]
    document.build(story, onFirstPage=footer, onLaterPages=footer)
    print(OUTPUT)


if __name__ == '__main__':
    main()
