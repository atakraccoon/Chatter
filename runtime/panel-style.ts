export const panelStyle = `
    .chatter-mobile-panel {
        display: flex;
        flex-direction: column;
        height: 100%;
        min-height: 0;
        max-height: calc(100dvh - 5rem - env(safe-area-inset-top, 0px));
        color: var(--tblr-body-color);
        background: var(--tblr-bg-surface, #fff);
        border-radius: .6rem;
    }
    .chatter-mobile-header {
        display: flex;
        flex-shrink: 0;
        align-items: center;
        justify-content: space-between;
        gap: .75rem;
        padding: .85rem 1rem;
        border-bottom: 1px solid var(--tblr-border-color, #dce1e7);
    }
    .chatter-mobile-header h2,
    .chatter-mobile-card h3,
    .chatter-mobile-panel p {
        margin: 0;
    }
    .chatter-mobile-body {
        display: grid;
        align-content: start;
        gap: .75rem;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior-y: contain;
        padding: 1rem;
        padding-bottom: calc(1rem + env(safe-area-inset-bottom, 0px));
    }
    .chatter-mobile-card {
        display: grid;
        min-width: 0;
        gap: .75rem;
        border: 1px solid var(--tblr-border-color, #dce1e7);
        border-radius: .65rem;
        padding: .85rem;
        margin: 0;
    }
    .chatter-mobile-card summary {
        cursor: pointer;
        font-size: 1rem;
        font-weight: 600;
    }
    .chatter-mobile-details {
        display: grid;
        gap: .75rem;
    }
    details.chatter-mobile-card > .chatter-mobile-details {
        margin-top: .75rem;
    }
    .chatter-mobile-card legend {
        float: none;
        width: auto;
        font-size: .9rem;
        font-weight: 600;
    }
    .chatter-mobile-field input,
    .chatter-mobile-field select {
        font-size: 1rem;
        min-height: 44px;
    }
    .chatter-mobile-panel .btn {
        min-height: 44px;
        white-space: normal;
    }
    .chatter-mobile-ptt.btn {
        font-size: 1.15rem;
        font-weight: 700;
        min-height: 76px;
        width: 100%;
        touch-action: none;
        user-select: none;
        -webkit-touch-callout: none;
    }
    .chatter-mobile-status {
        overflow-wrap: anywhere;
    }
    .chatter-voice-state {
        display: grid;
        gap: .35rem;
        padding: .8rem;
        border: 1px solid var(--tblr-border-color, #dce1e7);
        border-radius: .65rem;
        background: var(--tblr-bg-surface-secondary, #f6f8fa);
    }
    .chatter-voice-state.is-connected {
        border-color: var(--tblr-success, #2fb344);
    }
    .chatter-voice-state p {
        font-size: .9rem;
        line-height: 1.4;
    }
    .chatter-current-channel {
        font-weight: 600;
        overflow-wrap: anywhere;
    }
    .chatter-mobile-signout.btn {
        width: 100%;
        font-weight: 600;
    }
    .chatter-mobile-app-panel,
    .chatter-mobile-web-panel {
        position: fixed;
        z-index: 1055;
        inset: calc(.5rem + env(safe-area-inset-top, 0px))
            calc(.5rem + env(safe-area-inset-right, 0px))
            calc(.5rem + env(safe-area-inset-bottom, 0px))
            calc(.5rem + env(safe-area-inset-left, 0px));
        height: auto;
        max-height: none;
        border: 1px solid var(--tblr-border-color, #dce1e7);
        box-shadow: 0 .25rem 1rem rgb(0 0 0 / 25%);
    }
`;
