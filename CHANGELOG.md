# Changelog

## 0.3.1 (unreleased)

- A mount keeps its movement history on its rider's turn. Foundry only keeps one for tokens that are in the combat, and with Token Mounting it is usually the rider who is in it, not the mount, though the mount is what moves. So nothing was kept: the range of a mounted character was back to full after every move, the ruler started counting again from nothing, and the turn left no trail. A mount carrying someone who is in a combat now keeps its history as a combatant does, and has it wiped when a turn starts.

## 0.3.0

Scenes with no grid.

- The range is drawn on a scene with no grid. There are no spaces to paint, so each band is an area, in the same colours and in either look. Walls cast shadows in it: the range goes round the ends of walls, a place behind one is coloured by what it costs to walk round to it, and a place with no way in is left out. Open doors let it through. Movement already used, waypoints, the pinned range and Range while dragging all work as on a grid.
- Pathfinding on a scene with no grid. A route that is stopped short turns just off the end of each wall in its way, by the shortest way there is, and costs what the range shows.
- A player under token vision is shown the range only where they can see at that moment.
- Not yet, with no grid: difficult terrain is not counted in the range, and the route and the trail are core's ruler line.

Fallout 2d20.

- A preset for Fallout 2d20, which had none, so no range was drawn. Fallout moves by zones and nobody has a speed, so every token gets the same range: one zone for a move and two for a sprint, a zone being 10 of the scene's distance units. Fallback speed sets another zone size.
- Step sounds follow what a Fallout character wears: a robot's plating is plate, any other armor is the middle weight, clothing is cloth.

Power armor.

- Power armor has footsteps of its own: the clank and whirr of a walking machine, a stride at a time. They are robot steps recorded by Lee Barkovich, used under CC-BY 3.0 and credited in `assets/sounds/CREDITS.md`. A token named as power armor has them (power armor, exosuit, T-45, T-60, X-01 and so on), which covers a suit that stands as a token for a character to climb into: with Token Mounting it is the suit that walks, so the suit is what is heard. A Fallout character wearing power armor has them too, and Token Configuration's Step sound has a Power armor choice for anything else.
- Power armor walks slower: 4 spaces a second where everything else goes at the walk speed, 6 unless you have changed it. A new world setting, Power armor walk speed, sets the pace. It is how the move is animated, not how far the token can go, and someone mounted on a suit of power armor moves at the suit's pace.
- A world can use its own recordings for power armor steps: a new world setting names a folder, and every audio file in it is played in turn in place of the built-in steps.
- The `step` hook's sound and `getStepClass` can now say `power`.

Pathfinder and Starfinder.

- In Pathfinder and Starfinder 2e the range follows the pointer again as a token is dragged: it re-centres on the pointer, shrinks by what the route so far has cost, and dims what has gone out of reach, so you can see what the actions you have left can still reach from there. 0.1.2 had stopped this in every system to fix the colours in D&D, where a space back towards the start was painted as a dash. Every other system keeps the range where the token was picked up.
- A new setting for each user, Range while dragging, chooses between the two: suit the game system, follow the pointer, or stay where the token was picked up.

## 0.2.0

Teleport, for the GM.

- A GM-only key, J by default, puts the selected tokens down where the pointer is, with no drag. It is for setting a scene: make a token ready out in the padding round the map, hidden or however it needs to be, then put it where it belongs. Nothing is walked, so there is no route, ruler, trail, hop or footstep, walls and terrain are not in the way, and no movement is spent.
- A group lands as a group. The middle of the selection goes to the pointer and every token keeps its place round it, on a space of its own. A group put down at the edge of the canvas is slid back onto it whole.
- Hold Shift to land off the grid. Ctrl+Z takes a teleport back. Locked tokens stay where they are. With Token Mounting, teleporting a rider teleports its mount and everyone on it.
- Players cannot bind or trigger the key, and nobody's view moves.
- The API gains `teleportTokens`.
- Checked on Foundry 14.371, which needed no changes here. The fix it brings for hidden tokens showing their measured movement to players covers this module's trail as well.

## 0.1.2

- The range no longer changes colour under a token that is dragged back towards where it started. It was being measured again from wherever the pointer was, as though the route so far were already spent, so after dragging out a full move the spaces back towards the start were painted as a dash although dragging there is a short move. It is now measured from the last waypoint dropped, or from the start when there is none: a plain drag shows the same range from pick-up to drop, and the range moves on and dims what is out of reach only when a waypoint fixes part of the route.
- A plain drag no longer searches the range again on every space the pointer crosses.

## 0.1.1

Hooves and wings.

- A horse gallops. Anything named as a hoofed animal (horse, pony, mule, elk, centaur and so on, in the token's name or its actor's) has hoofbeats for steps: one stride of a gallop, three beats, on every third space or so. It starts on a landing and waits out its own length, so it keeps time with the token and keeps its pace at any walk speed.
- Wings are heard in the air and nowhere else. Anything named as a winged creature (dragon, wyvern, griffon, eagle, bat and so on) beats its wings about once a second while its movement action is Fly. Walking, the same creature makes its footsteps and no wing sound. A creature with no wings still flies in silence.
- Token Configuration: Step sound has a Hooves choice, and there is a new Flight sound (wingbeats, silent, or go by the creature), for what the names miss.
- Hoofbeats and wingbeats are recordings of something Large, so "big creatures sound big" leaves a Large horse as recorded and lowers them from Huge up.
- The `step` hook is passed the sound of the landing, and the API gains `getStepClass`, `hasWings` and `getMovementSound`.
- The recordings are public-domain (CC0) work: a gallop on grass by StephenSaldanha, cut to one stride by congusbongus, and a wing flap by AntumDeluge from a recording by dave.des. The gallop had ticks in it, which `tools/build-creature-sounds.mjs` finds and turns down. Credited in `assets/sounds/CREDITS.md`.

Works with Scorpious187's Token Mounting.

- A rider who steers a mount is shown the mount's range: its speed and what it has left this turn. Before, the range was the rider's own, though it is the mount that moves and pays.
- The range follows the token a drag is really moving. Token Mounting 0.6.0 hands a rider's drag to its mount; the range, and the route it follows, are then the mount's from the first frame.
- A passenger is shown no range and no lit route, since they cannot move until they dismount.
- Riders rise and fall with their mount. Before, the mount hopped underneath riders who slid along flat.
- A token carried by its mount no longer gets a trail for the ride. Any movement action marked as not visualized is now left out of trails, as core's ruler leaves it out.

## 0.1.0

First version.

- Lift animation for moving tokens: hop from space to space, or lift, glide and set down. Per-user, with adjustable height and zoom.
- Walk speed setting: how fast tokens travel, in spaces per second, for the whole world.
- Step sounds on each landing that match what the token wears: unarmored, light, medium and heavy armor each have their own set of four recorded footsteps. The armor is read from the actor in D&D 5e, Pathfinder 2e and Starfinder 2e; a GM can set it for any token in Token Configuration (Identity tab, Step sound), and other packages can supply it through the `getArmorClass` hook. Per user, Step sound picks between matching the armor, one set for everyone, and the original synthesised tap; a custom file for the world still overrides them all. The recordings are public-domain (CC0) work by HaelDB, Kenney and artisticdude, credited in `assets/sounds/CREDITS.md`.
- Big creatures sound big: steps from a token two or more spaces across are played lower, with more bass, and ring in the room after they land. A little for Large, more for Huge, most for Gargantuan. It goes by the token's footprint, so it works in any system and with any step sound, the world's custom file included. Per user, on by default.
- Pathfinding: when the straight route is blocked, the cheapest route round is planned, using whatever the game system counts as blocking. When it gets there but crosses something that costs extra (difficult terrain; in D&D 5e the space of a creature the token can pass through), a cheaper route is taken if there is one, so the cost on the ruler matches the range overlay. Per-user switch. Routes are found within the same frame, so the ruler and the range overlay never wait on a search.
- Tokens walk the spaces their route shows: every turn of a route is a waypoint, where core slides a token along the straight line between the two ends of a leg.
- The overlay follows the route as you drag: it re-centres on the route's end with the movement that is left, and dims the spaces the route has put out of reach.
- Tiles style for the overlay, after the look of Aeris Tokens: each reachable space is a rounded tile, the area has a soft pulsing glow round it and a slow shimmer across it, and the route being dragged is a lit strip with a ring on every step in place of core's line and squares (the distance label stays). The trail a token walks is drawn the same way: the dropped route stays, keeps its colour, and dims step by step behind the token; in combat the turn's movement so far shows as faint tiles. Following the HUD, the Tiles style is all shades of the device's main colour: bold nearest the token, each band further out 20% darker and fainter, with a fine line between bands. Every step of a route and of a trail is in the colour of the band its distance falls in. Per-user settings: Range style (Tiles or Flat), Animate the range, Light up the route.
- Reachable-space overlay while dragging, in bands, on square and hex grids. Honours walls, terrain cost, the grid's diagonal rule and whatever the game system adds to movement constraints.
- Speed presets for dnd5e, pf2e, sf2e, pf1, D35E, sfrpg, a5e and swade, plus a configurable data path and fallback speed for everything else.
- In combat, the range shrinks by movement already used this turn.
- Keybinding (M) to pin the selected token's range without dragging.
- GM-only hold key (G) that brings every player's view along with the tokens the GM moves. Players' movement never moves anyone else's view.
- Colour scheme, per user: Suit the game system (the default: green, yellow and red for the three Strides in Pathfinder and Starfinder 2e, the Character HUD's device everywhere else), Match my Character HUD, or My own colours.
- The diagonal rule comes from core's Square Grid Diagonals setting; under the alternating rules the count carries across a turn as core's ruler counts it.
- `getMovementRanges`, `getArmorClass` and `step` hooks and a small API for integrations.
