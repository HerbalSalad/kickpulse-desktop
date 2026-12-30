// electron/obzidian-client.ts — a persistent connection to Obzidian
// (kickpulse-streamer-qt, our own OBS/Meld competitor) — added just like
// OBS/Meld, 2026-11-08, direct request: "Should be able to switch scenes,
// and everything just like OBS and meld can."
//
// Obzidian's own engine/src/qt_app/ObsWebSocketServer.h deliberately
// implements the real, documented obs-websocket v5 wire protocol (default
// port 4455, same as real OBS) specifically so a tool already built against
// it — this app's existing OBS integration — can drive it with zero new
// protocol work. That's exactly what this file is: a second, independent
// instance of the SAME createObsProtocolClient() implementation obs-client.ts
// uses, just pointed at Obzidian's own connection instead. See
// obsProtocolClient.ts for the real logic — this file only exists so main.ts
// can hold two independent connections (a streamer could theoretically run
// OBS AND Obzidian, even though in practice Obzidian is meant to replace OBS
// outright, same "not every user uses the same tool" reasoning Meld support
// already established) under clearly distinct names.
//
// Aitum Vertical (client.*AitumBacktrack) is an OBS plugin with no Obzidian
// equivalent, so those calls mean nothing on this connection.
import { createObsProtocolClient } from './obsProtocolClient';

export const client = createObsProtocolClient('Obzidian');
