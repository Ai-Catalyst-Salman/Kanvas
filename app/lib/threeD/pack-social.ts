import { PALETTES, arrow, bubble, check, circle, drop, ellipse, gear, heart, packBuilder, pin, plus, poly, rrect, scallop, shield, star } from "./lighting";

/** Batch 11 3D pack: Social, UI & Badges (28). */
const { items, add, vol } = packBuilder("social");

add("heart", "Heart", "heart like love favourite", vol("heart", PALETTES.red, [{ d: heart(100, 104, 64), depth: 14 }]));
add("like", "Like", "like thumbs up approve", vol("like", PALETTES.blue, [{ d: "M44,92H70V160H44Z", depth: 8, tone: "dark" }, { d: "M76,92L104,40C116,40 122,50 118,66L112,86H150A14,14 0 0 1 162,104L148,152A12,12 0 0 1 136,160H76Z", depth: 12 }]));
add("star", "Star rating", "star rating review favourite", vol("star", PALETTES.amber, [{ d: star(100, 104, 72, 5), depth: 14 }]));
add("chat", "Chat bubble", "chat message comment talk speech", vol("chat", PALETTES.violet, [{ d: bubble(30, 40, 140, 96), depth: 12 }, ...[0, 1, 2].map((i) => ({ d: circle(70 + i * 30, 88, 9), depth: 0, tone: "white" as const }))]));
add("bell", "Notification bell", "bell notification alert reminder", vol("bell", PALETTES.amber, [{ d: "M100,30A50,50 0 0 1 150,80V120L166,140H34L50,120V80A50,50 0 0 1 100,30Z", depth: 12 }, { d: circle(100, 154, 14), depth: 6, tone: "dark" }, { d: circle(148, 46, 16), depth: 4, tone: "accent" }]));
add("location", "Location pin", "location pin map place gps", vol("location", PALETTES.red, [{ d: pin(100, 82, 56), depth: 12 }, { d: circle(100, 76, 20), depth: 0, tone: "white" }]));
add("check-badge", "Check mark", "check tick done complete success", vol("check-badge", PALETTES.green, [{ d: circle(100, 100, 68), depth: 12 }, { d: check(100, 104, 38), depth: 3, tone: "white" }]));
add("verified", "Verified badge", "verified badge official tick", vol("verified", PALETTES.blue, [{ d: scallop(100, 100, 72, 12, 8), depth: 12 }, { d: check(100, 104, 32), depth: 3, tone: "white" }]));
add("plus", "Add button", "plus add new create button", vol("plus", PALETTES.violet, [{ d: circle(100, 100, 66), depth: 12 }, { d: plus(100, 100, 36, 0.24), depth: 3, tone: "white" }]));
add("toggle", "Toggle switch", "toggle switch on off setting ui", vol("toggle", PALETTES.green, [{ d: rrect(30, 68, 140, 64, 32), depth: 10 }, { d: circle(136, 100, 26), depth: 6, tone: "white" }]));
add("search", "Search", "search find look ui", vol("search", PALETTES.slate, [{ d: `${circle(88, 88, 50)}${circle(88, 88, 32)}`, depth: 12 }, { d: "M118,126L130,114L170,154L158,166Z", depth: 10 }]));
add("home", "Home", "home house main ui", vol("home", PALETTES.orange, [{ d: "M100,34L172,96H152V164H112V124H88V164H48V96H28Z", depth: 12 }]));
add("user", "Profile", "user profile account avatar person", vol("user", PALETTES.sky, [{ d: circle(100, 70, 34), depth: 10 }, { d: "M40,170A60,60 0 0 1 160,170Z", depth: 10 }]));
add("users", "Community", "users community group team people", vol("users", PALETTES.teal, [{ d: circle(66, 78, 24), depth: 8, tone: "accent" }, { d: "M24,160A42,42 0 0 1 108,160Z", depth: 8, tone: "accent" }, { d: circle(124, 70, 30), depth: 10 }, { d: "M70,168A54,54 0 0 1 178,168Z", depth: 10 }]));
add("share", "Share", "share send network social", vol("share", PALETTES.violet, [{ d: "M60,92L136,52L142,64L66,104ZM66,96L142,136L136,148L60,108Z", depth: 6, tone: "dark" }, { d: circle(56, 100, 24), depth: 10 }, { d: circle(140, 56, 24), depth: 10 }, { d: circle(140, 144, 24), depth: 10 }]));
add("bookmark", "Bookmark", "bookmark save favourite later", vol("bookmark", PALETTES.rose, [{ d: "M58,28H142V172L100,140L58,172Z", depth: 12 }]));
add("flag", "Flag", "flag milestone goal report", vol("flag", PALETTES.red, [{ d: rrect(44, 28, 12, 148, 5), depth: 6, tone: "dark" }, { d: "M56,36H160L140,72L160,108H56Z", depth: 10 }]));
add("crown", "Crown", "crown king queen premium vip best", vol("crown", PALETTES.gold, [{ d: "M30,70L68,104L100,46L132,104L170,70L156,152H44Z", depth: 12 }, { d: rrect(44, 152, 112, 16, 4), depth: 6 }], "metal"));
add("ribbon", "Award ribbon", "award ribbon badge prize rosette", vol("ribbon", PALETTES.blue, [{ d: poly([[70, 110], [50, 176], [76, 164], [90, 186], [100, 120]]), depth: 6, tone: "accent" }, { d: poly([[130, 110], [150, 176], [124, 164], [110, 186], [100, 120]]), depth: 6, tone: "accent" }, { d: scallop(100, 82, 56, 14, 6), depth: 10 }, { d: circle(100, 82, 34), depth: 0, tone: "white" }]));
add("medal", "1st place medal", "medal first place winner gold rank", vol("medal", PALETTES.gold, [{ d: poly([[66, 24], [96, 24], [116, 90], [86, 90]]), depth: 4, tone: "accent" }, { d: poly([[134, 24], [104, 24], [84, 90], [114, 90]]), depth: 4, tone: "accent" }, { d: circle(100, 124, 46), depth: 10 }, { d: "M94,104L108,98V150H94Z", depth: 0, tone: "dark" }], "metal"));
add("notification", "Notification dot", "notification badge count dot unread", vol("notification", PALETTES.red, [{ d: rrect(40, 52, 96, 96, 26), depth: 10, tone: "white" }, { d: circle(140, 56, 28), depth: 10 }]));
add("smile", "Smile emoji", "smile emoji happy face", vol("smile", PALETTES.amber, [{ d: circle(100, 100, 68), depth: 12 }, { d: ellipse(76, 84, 9, 13), depth: 0, tone: "dark" }, { d: ellipse(124, 84, 9, 13), depth: 0, tone: "dark" }, { d: "M64,112H136A36,36 0 0 1 64,112Z", depth: 0, tone: "dark" }]));
add("fire", "Trending fire", "fire trending hot streak flame", vol("fire", PALETTES.orange, [{ d: drop(100, 108, 66), depth: 12 }, { d: drop(100, 128, 32), depth: 0, tone: "accent" }]));
add("eye", "Views", "eye view visibility watch", vol("eye", PALETTES.sky, [{ d: "M20,100C60,40 140,40 180,100C140,160 60,160 20,100Z", depth: 10 }, { d: circle(100, 100, 30), depth: 0, tone: "white" }, { d: circle(100, 100, 14), depth: 0, tone: "dark" }]));
add("gear", "Settings", "settings gear preferences ui", vol("gear", PALETTES.slate, [{ d: `${gear(100, 100, 70, 8)}${circle(100, 100, 24)}`, depth: 12 }]));
add("trash", "Delete", "trash delete bin remove", vol("trash", PALETTES.red, [{ d: "M52,64H148L138,170H62Z", depth: 10 }, { d: rrect(40, 44, 120, 16, 6), depth: 6 }, { d: rrect(82, 30, 36, 16, 5), depth: 4, tone: "dark" }]));
add("download", "Download", "download save arrow down", vol("download", PALETTES.green, [{ d: arrow(100, 84, 56, Math.PI / 2), depth: 12 }, { d: rrect(40, 150, 120, 18, 8), depth: 8, tone: "dark" }]));
add("lock-shield", "Privacy", "privacy shield lock secure safe", vol("lock-shield", PALETTES.violet, [{ d: shield(100, 100, 72), depth: 12 }, { d: rrect(78, 96, 44, 36, 6), depth: 0, tone: "white" }, { d: "M86,96V86A14,14 0 0 1 114,86V96H106V86A6,6 0 0 0 94,86V96Z", depth: 0, tone: "white" }]));
export const PACK = { id: "social", title: "Social, UI & Badges", items };
