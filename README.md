# Scorpious187's Token Movement

Makes moving a token feel like moving a miniature, on any game system, for Foundry VTT v14.

- **Lift and hop.** A moving token rises off the map, hops from space to space and lands. Or pick the glide: lift once, slide, set down.
- **Step sounds.** A footstep each time a token you can see lands on a space, and it sounds like what the token wears: cloth when unarmored, leather in light armor, leather and mail in medium, plate in heavy. Or one sound for everyone, or your own file. Large, Huge and Gargantuan tokens step lower, with more bass, and ring in the room.
- **Hooves and wings.** A horse gallops: hoofbeats in place of footsteps, for anything named as a hoofed animal. A dragon, a griffon or a bird is heard beating its wings, but only while its movement action is Fly. On the ground it walks like anything else.
- **Reachable spaces.** While you drag a token, the spaces it can get to light up as tiles with a soft glowing edge, in bands: its move, then a dash (or a second and third Stride in Pathfinder and Starfinder 2e). The route you are dragging is a lit strip with a ring on every step, and it stays under the token as it walks, dimming behind it.
- **A way round.** When the straight route is blocked, the cheapest route round is planned for you.
- **With a grid or without.** On a scene with no grid the range is drawn as areas, and a route bends round the ends of the walls in its way.
- **System-agnostic.** Speeds are read from a data path on the actor. Presets cover common systems; one setting covers the rest.
- **Your camera stays yours.** Nobody's movement moves anybody else's view. The one exception is a GM-only key the GM holds on purpose.
- **Teleport, for the GM.** One key puts the selected tokens down where the pointer is: no drag, no route, no walls in the way. A group keeps its formation.
- **Colours that suit the game.** With [Scorpious187's HUD UI](https://github.com/nscarpinatodev/scorpious187s-scifi-character-hud) active, the range takes its colour from the device you wear: one colour, bold nearest the token and darker and fainter with each band further out. Pathfinder and Starfinder 2e get green, yellow and red for the first, second and third Stride.

![Dragging a token round an enemy: reachable spaces as tiles, the route as a lit strip with a ring on each step](docs/screenshots/10-tiles-style.jpg)

On video: [the range, the route and the walk in the Tiles style](docs/media/tiles-style.mp4), and [the walk on its own at quarter speed](docs/media/tiles-trail-slow.mp4).

![The Flat style: the reachable spaces in the HUD's colours, with core's ruler on top](docs/screenshots/01-drag-range-hud-colours.jpg)

![A token walking three spaces and back: one hop per space](docs/media/walk-hop.gif)

The same walk as video: [hop at real speed, with step sounds](docs/media/walk-hop.mp4), [hop at quarter speed](docs/media/walk-hop-slow.mp4), [glide](docs/media/walk-glide.mp4). The frames are captured from the game canvas at 60 fps; the step sounds in the first video are the module's own files, placed at the frames where it plays them.

![A token mid-hop: the art lifts and grows while the selection frame stays on the ground](docs/screenshots/02-hop-mid-air.jpg)

Inspired by [Aeris Tokens](https://gitlab.com/aeris-fvtt/aeris-tokens) by Robin Chand, which targets v12–v13. This is an independent implementation for v14 that shares no code or assets with it.

## How it differs: it sits on top of core

Foundry v13 and v14 gained real token movement: waypoints, a ruler that shows the route to everyone, movement actions, terrain cost, and a per-turn movement history. This module does not replace any of it.

| You see | Who does it |
| --- | --- |
| The distance labels, and the routes other players are planning | Core's token ruler (or your system's) |
| The lit route under your own drag, and the trail a token walks | This module, in the Tiles style. In the Flat style both are core's line and squares |
| A route around a wall | This module. Core on its own draws a straight route and stops it at the wall |
| Other players seeing your planned move | Core |
| Whether a step is blocked, and what it costs | Core and your system, asked one step at a time |
| The lift, the hop, the footfall | This module |
| The painted reachable area | This module |

Because every step is priced and tested by asking the token itself, the painted area agrees with what the system will actually allow. In D&D 5e that means spaces held by enemies are left out, and terrain is costed by dnd5e's own cost function, with no D&D-specific code here. Ground a region makes harder going, with core's Modify Movement Cost or a system's own terrain, is priced the way the system prices it: twice the distance in D&D 5e, 5 ft more for each space in Pathfinder 2e. Players are only shown spaces they have seen, and a wall only blocks their overlay once they have seen it, the same rule core uses for its path preview. Terrain is the same: it counts for a player once they have seen the ground it is on.

Nothing is sent over a module socket. Each client already animates every move, so each plays its own hop and its own footsteps.

It also reads Foundry's settings rather than assuming them. The diagonal rule is whatever **Square Grid Diagonals** is set to in the core settings, including Alternating (1/2/1) and (2/1/2), and under those the count carries across a turn the way core's ruler counts it: if a token has already taken one diagonal this turn, the next one is priced as the second. Unconstrained movement and token auto-rotate are core's and are left alone.

## While you drag

When a drag starts, the overlay shows everything the token could reach. What it does next is yours to choose, with **Range while dragging**, and left alone it suits the game system.

**It stays where the token was picked up.** This is how it is everywhere but Pathfinder and Starfinder 2e. For a plain drag the range you saw at pick-up is what it goes on showing until you let go. Wherever the pointer goes, Foundry plans the route there afresh from the start, so a space's colour always says what it costs to drag the token to it: back towards the start is a short move again, and is coloured as one.

**It follows the pointer.** This is how it is in Pathfinder and Starfinder 2e, where each band is an action. With every space the pointer crosses, the range re-centres on it and shrinks by what the route so far has cost: Stride 25 ft of a 20 ft Speed and what is round the pointer is the 15 ft left of the second action, then the third. The spaces the route has put out of reach are dimmed. Drag back towards the start and the range grows again. A space behind the pointer is coloured as a move on from the pointer, not as the short drag it would be, which is the price of counting this way.

![Pathfinder 2e: a 20 ft creature dragged 25 ft. Round the pointer is what is left of its second action in yellow and its third in red; the dark tiles are out of reach from there](docs/screenshots/16-pf2e-follow.jpg)

Either way, dropping a waypoint fixes the route up to it, and the overlay follows:

- It re-centres on the waypoint and shows what the movement left after it can still reach, in the same band colours. A band the route has used up drops out.
- Spaces that were reachable when the drag began but are not any more are dimmed, so you can see what the route so far has cost.
- Take the waypoint back and the range before it returns. Drop or cancel and it clears.

The route's cost is core's own figure, the same one on the ruler label, so the two always agree: waypoints, difficult terrain, the diagonal rule and movement already used this turn are all in it.

![A waypoint dropped 15 ft along a route, and the route going on from it: the brightest tiles are what is left of the move from the waypoint, the fainter ones need the dash, and the dark ones in the corners are what the route so far has put out of reach](docs/screenshots/08-live-route.jpg)

On video: [the range through a plain drag, then a waypoint](docs/media/live-drag.mp4).

## The look

There are two styles, chosen per user with **Range style**.

**Tiles** (the default) follows the look of Aeris Tokens:

- Every reachable space is its own tile, a little smaller than the space and with rounded corners, so the map's grid shows between them.
- Following the HUD, the whole range is one colour. The nearest band is the device's main colour, drawn bolder than the opacity setting; each band beyond it is 20% darker than the one before and fainter. A fine line runs between the tiles where one band gives way to the next.
- A soft glow runs round the outside of the whole area and pulses slowly. A faint shimmer drifts across the tiles. **Animate the range** turns both off for a still overlay.
- The route you are dragging is a brighter strip of tiles with a ring on each step and a line joining them. A step the system will not allow is tinted red.
- Spaces the route has put out of reach stay as dark tiles.
- When you drop the token the route stays where it is, in the same colour, and is used up as the token walks: each step it reaches dims to a faint tile with a dot, and the rings ahead wait for it. Out of combat the trail goes when the walk ends.
- In combat, where Foundry keeps this turn's movement, hovering a token or holding Alt shows its turn so far in the same faint tiles, and a new drag carries on from the end of them.

![A token part-way along its route: faint tiles and dots behind it, lit tiles and rings ahead](docs/screenshots/11-walking-trail.jpg)

![In combat: 20 ft already walked this turn, shown as faint tiles, and a new route being dragged from where it ended](docs/screenshots/12-trail-in-combat.jpg)

Every step of a route is drawn in the colour of the band its distance falls in, so the route itself shows where the move ends and the dash begins: in D&D the first 30 ft of a speed-30 route are in the move colour and the rest in the dash shade; in Pathfinder the first Stride's worth is green, the second yellow and the third red. The route's tiles are a lighter, brighter version of those colours so they stand out of the range, and each step keeps its colour when the route becomes the trail.

For these routes Foundry's own line, waypoint dots and highlighted squares are hidden, so nothing is drawn twice. Foundry still decides what is on a trail, when it is shown and who sees it, and its distance labels stay. Untick **Light up the route** to keep Foundry's ruler as it is and have tiles for the range alone.

**Flat** is a plain tint with a hard outline round each band, under core's ruler. The screenshots further down this page that show a thick route line were taken in it.

The tiles are drawn with this module's own geometry on square and hex grids; nothing is taken from Aeris Tokens but the idea.

## Finding a way round

Foundry has a hook for pathfinding but no pathfinder: left alone, a drag is a straight line that stops at the first wall. This module fills the hook in.

- If the straight route gets where you are dragging and nothing on it costs extra, it is the route. On open ground the spaces and the cost are what they always were.
- If it is stopped short, the cheapest route round is searched for and its corners are added to the route as waypoints. The ruler, the cost and the live range all follow.
- If it gets there but crosses something that costs extra, such as difficult terrain or, in D&D 5e, the space of a creature you can squeeze past, a cheaper route is taken when there is one. So the cost on the ruler is always the cost the range overlay shows for that space. Place a waypoint of your own on the way to go through anyway.
- The token walks the spaces the route shows. Core draws and prices a leg as the staircase of spaces under it but slides the token along the straight line between its ends; here every turn of the staircase is a waypoint, so the token goes from space to space as drawn.
- "In the way" means whatever your game system says blocks a step, so in D&D 5e the route goes round enemies as well as walls.
- A player's route is only bent by walls they have seen, the same rule core applies to its own preview. Difficult terrain they have not seen does not bend it either.
- If there is no way round within reach, you get core's answer: the route stops at the obstacle.
- The route is worked out on the spot, in about a millisecond once a drag is under way, so the route and the range keep up with the pointer as it crosses each space. Nothing waits on a search.
- Waypoints you place yourself are kept; each leg between them is routed on its own.

The search can be switched off per user with **Find a way round**, which you will want if another module does your pathfinding. If such a module is already answering, this one stands aside. Switched off, routes are core's straight ones, still walked space by space.

![The route bending round the end of a wall, 55 ft in all](docs/screenshots/09-pathfinding.jpg)

On video: [dragging behind a wall and walking the route](docs/media/pathfinding.mp4). And [a three-action move in Pathfinder 2e](docs/media/pf2e-three-actions.mp4): 90 ft, three Strides, round a wall. The wall line is drawn onto the video; walls are not visible on the token layer in play.

## Closed doors

To Foundry a closed door is a wall: a drag stops at it, and a pathfinder goes round. But it is the one wall you can do something about, so a route is allowed to go up to a door you could open, and you are asked about it when your token gets there.

- Drag through a closed door and the route goes as far as the space before it. The rest is shown as out of reach, as core shows it. The token walks there and you are asked: **Open and carry on**, or **Stop here**.
- Open it and the token goes on to where you dropped it, by way of any waypoints you placed past the door. Another closed door further on asks again when the token gets to it.
- Only a door you could open by clicking it is asked about: an ordinary door, shut and not locked, that you have permission to open and, as a player, can see. A locked door is a wall. So is a secret door, to everyone, the GM included, so that nothing a player is watching gives one away. A wall a player has not seen yet never decides whether they are asked, so being asked, or not, says nothing about what is behind the door.
- An open way round that is only a couple of spaces longer is taken first, so you are not asked about a door for nothing.
- The range does not change. Beyond a closed door is out of reach until the door is open.
- Tokens dragged together are asked once between them. A mounted rider is asked by name, and it is the mount that goes through.
- It works with or without a grid.
- It is a question for whoever is dragging. Nobody else's camera moves and nobody else is asked.

![A token stopped before a closed door, and the question under it: open and carry on, or stop here](docs/screenshots/19-door-prompt.jpg)

**In combat in Pathfinder and Starfinder 2e, opening a door ends the move.** There it is an Interact action, and a Stride does not carry on past it. So the question is only whether to open the door, and when you do:

- the token stays where it is, at the door;
- the Stride it was making is over, however little of it was walked, and the Interact takes the next action;
- the range, the colours of the next route and the trail all count what is left of the turn from the door.

A character with a Speed of 25 ft who walks 10 ft to a door and opens it has spent a Stride and an Interact. What is drawn from the door is one Stride of 25 ft, in the third action's colour. Opening a door you are already standing at costs only the Interact. The next turn starts afresh. Outside combat, and in every other system, the token carries on through.

![Pathfinder 2e in combat: the question says opening the door is an Interact action and ends the move](docs/screenshots/20-door-action.jpg)

![After the door: the trail up to it in the first action's colour, and one Stride left from the door in the third's](docs/screenshots/21-door-range.jpg)

Switch the question off per user with **Ask to open doors**, and a closed door is a wall again.

## Conditions, in Pathfinder and Starfinder 2e

The three bands are the three actions of a turn, so a creature that does not have three actions is not shown three bands.

| The creature is | What is drawn |
| --- | --- |
| slowed 1, or stunned 1 | two bands |
| slowed 2, or stunned 2 | one band |
| slowed and stunned | whichever takes more. Stunned overrides slowed; they are not added |
| quickened | a fourth band, in blue |
| immobilized, grabbed, restrained, paralyzed, petrified or unconscious | nothing. It is going nowhere |
| prone | what it can Crawl: one space for each action |

- A pinned range changes as a condition is put on or taken off.
- Prone is the system's doing as much as the module's: it changes the token's movement action to Crawl, and the module reads the Crawl the system worked out for that creature in place of its Speed.
- A quickened creature's extra action cannot always be spent on a Stride. That depends on what made it quickened, which the module does not know, so the fourth band is drawn and the rule is left to the table.
- Conditions that change Speed itself, a penalty from being encumbered for one, were always counted, because the system has already taken them off the Speed the module reads.
- The world setting **Conditions change the range** turns all of this off, and three bands are drawn whatever the creature's state.

![A prone, quickened character: one space for each of four actions, the fourth in blue](docs/screenshots/22-conditions.jpg)

## Enemies in the way

Foundry lets a token walk through any other token. Pathfinder and Starfinder 2e do not let a creature move through an enemy's space, so there the module plans round them:

- **The range does not reach through an enemy.** A space behind one is coloured by what it costs to walk round to it, and left out if there is no way round.
- **A route goes round an enemy** when it is dragged through one, by the shortest way there is, as it goes round a wall.
- **With no way round, the route stops in the space in front of the enemy.** The rest is shown as out of reach, and the token walks as far as it can. In Pathfinder and Starfinder 2e you are then asked whether to Tumble Through: see below.

Who is in the way:

- An enemy is a creature of the other alliance, by the system's own reckoning: the party against the opposition. A creature with no alliance is nobody's enemy. Allies never block.
- The dead do not block. Neither does a creature three sizes larger or smaller, and a Tiny creature may go through anyone's space.
- A token the GM has hidden does not block, and for a player neither does one they cannot see. A route never bends round something the player has not found.
- Only tokens at the same height: an enemy flying overhead is not in the way of one on the ground.
- A GM dragging with walls ignored (hold Ctrl) ignores enemies too.

It is planning, not policing: it shapes the range and the route of a drag, and a GM who means to go through still can. And it is about what a move may pass *through*. The module does not check where a move ends, so ending in an ally's space is still up to the table.

The world setting **Enemies block the way** has three choices. **Suit the game system** has it on in Pathfinder and Starfinder 2e and off elsewhere. **Always** turns it on in any system, going by token disposition, friendly against hostile, where the system has no word of its own for an enemy. **Never** turns it off. D&D 5e stops a move at an enemy itself, with its Movement Automation setting, and needs nothing from this. It does not apply on scenes with no grid.

![A route bent round an enemy standing in the straight line](docs/screenshots/23-enemy-round.jpg)

![An enemy in a doorway with no way round: the route stops in front of it and the rest is out of reach](docs/screenshots/24-enemy-stop.jpg)

## Tumble Through, in Pathfinder and Starfinder 2e

An enemy in the only way through is not the end of it in these games: a creature can Tumble Through. So when a route stops in front of an enemy and the token gets there, you are asked, as you are at a door: **Tumble Through**, or **Stop here**.

- Say yes and the check is rolled: Acrobatics against the enemy's Reflex DC. It is the system's own Tumble Through action that rolls it, so the modifiers, the roll dialog, the chat card and whether the DC is shown are all as your table has them.
- **On a success the token goes on through**, to where you dropped it, by any waypoints you placed on the way.
- **On a failure it stays where it is.** Its movement ends there.
- **Every space of the enemy's space costs double.** It is difficult terrain. A Medium enemy is one space, 10 ft where it would have been 5. A Large one is two spaces across, so it costs double twice, 20 ft, and with the step out the far side that is a whole Stride of 25. The route through is planned at that price, so it takes the cheapest way through there is: past a Huge enemy that can be across one corner.
- The question says what it will cost to get through and out the far side.
- Nothing is rolled without being asked. You are asked about one enemy at a time, because one action goes through one enemy, and not at all if you dropped the token *on* an enemy: a move may not end in an enemy's space.
- A door and an enemy behind it are asked about in turn.
- It is a question for whoever is dragging. Nobody else is asked and nobody's camera moves.

![The question in combat, in front of a Large enemy: what getting through costs, and that it will take a new action](docs/screenshots/25-tumble-prompt.jpg)

**In combat it is counted as the action it is.** Tumble Through is one action: a Stride, with the way through an enemy somewhere in it.

- If the action you are moving with has enough movement left to get through and out, the tumble is part of it. A character with a Speed of 25 ft who has walked 10 ft has 15 left, which is what a Medium enemy needs.
- If it has not, what you have walked so far was a Stride, the tumble starts a new action from in front of the enemy, and what was left of the Stride is given up. The question says so before you roll. The same goes if this action has already taken you through one enemy.
- On a success, the extra that the enemy's space costs is counted against your turn. Core records the move at what open ground costs, so its own ruler will show less than the module has counted; the range and the colours of the next route are right.
- On a failure the action is spent whole, whatever was left of it.
- If one action is not enough to get all the way through, by the rules it fails whatever is rolled. The question says that too, and the button becomes **Try anyway**. Whether to allow it is the table's call.

The same character walks 10 ft to a Large enemy and tumbles through it: a Stride for the 10 ft, and a Tumble Through that takes a whole action. One action is left, and what is drawn from the far side is one Stride, in the third action's colour.

![After tumbling through: the trail up to the enemy in the first action's colour, and one Stride left on the far side in the third's](docs/screenshots/26-tumble-through.jpg)

Outside combat nobody is counting, and the token simply goes through or does not. Switch the question off per user with **Ask to Tumble Through**, and the route just stops in front of the enemy.

## Without a grid

On a scene with no grid there are no spaces to count. Movement is measured in a straight line, and the range is drawn as areas, one for each band, in the same colours and in whichever look you use.

![A scene with no grid: the move and the dash as areas, a wall casting a shadow in them, a closed room cut out, and a route dragged round the end of the wall](docs/screenshots/17-gridless-range.jpg)

- **Walls cast shadows.** The range goes round the ends of walls. A place behind one is coloured by what it costs to walk round to it, and a place with no way in is left out.
- **Routes bend round wall ends.** Drag to somewhere the straight line cannot reach and the route turns just off the end of each wall in the way. It is the shortest way there is, and it costs what the range shows for that place.
- **Doors count.** A shut door is a wall; an open one lets the range and the route through.
- **Everything else carries over:** movement already used this turn, waypoints, Range while dragging, the pinned range, both looks, the hop and its sounds, and teleport.
- **A player under token vision** is shown the range only where they can see at that moment, so its outline never draws them a wall they have not found.

![The same drag with the range following the pointer: what is left of the dash round the pointer, the rest dimmed](docs/screenshots/18-gridless-follow.jpg)

Not yet, on a scene with no grid:

- **Difficult terrain is not counted in the range.** The cost on the ruler is core's and is still right.
- **The route and the walking trail are core's ruler line**, not the lit strip with a ring on every step.
- **A token is its middle**, as it is to core when it tests a move against walls. A Large creature is shown going through any gap its middle fits through.
- **The area is shaped by walls only.** Whatever else a game system counts as blocking is still honoured by the route, since the token is asked about every leg of it.

## Whose camera moves

A player moving a token never pans, zooms or otherwise pulls anyone else's view. There is no setting for it.

The GM has one tool: hold **G** while moving tokens and every player's view pans to follow that move, framing the whole group if several tokens moved together. Let go and moves are private again.

- The key is GM-only in Foundry's Controls and cannot be bound or triggered by a player.
- Each client checks that the move really came from a GM before following. A player who forged the request would be ignored.
- Hidden tokens are never followed, so the GM can hold the key through a mixed move without revealing anything.
- The GM's own view is not moved.

## Teleport

For setting a scene. Make a token ready where the players are not looking, out in the padding round the map: hide it, or whatever else it needs. Then select it, point at the space it belongs on and press **J**. It is there.

![Six tokens selected in the padding, one of them hidden; then the same six in the map, in the same formation round the pointer](docs/screenshots/15-teleport.jpg)

- **GM only.** The key is GM-only in Foundry's Controls and cannot be bound or triggered by a player, and the API call does nothing for one.
- **Nothing is walked.** No route, no ruler, no trail, no hop and no footsteps. Walls and terrain are not in the way and no movement is spent, in combat or out. It is core's own displace action, the one behind undo and cut and paste.
- **A group lands as a group.** Select several tokens and the middle of the selection goes to the pointer. Every token keeps its place round it, on a space of its own, whatever the sizes, on square and hex grids.
- **On the grid**, unless you hold **Shift**: then the selection is centred on the pointer to the pixel. On a gridless scene it always is.
- **Ctrl+Z** takes it back.
- **Kept on the canvas.** A group put down at the edge is slid back on whole, not squeezed.
- **Hidden stays hidden, and locked stays put.** Nobody's view moves either. To bring the players along, hold **G** as you press it, as with any other move.
- **With Token Mounting**, teleporting a rider teleports its mount, and the mount takes everyone on it.

The pointer has to be over the map. Over a sidebar or a window the key says so and moves nothing.

## With Token Mounting

[Scorpious187's Token Mounting](https://github.com/nscarpinatodev/scorpious187s-token-mounting) puts tokens on other tokens. When it is active (0.6.0 or later for all of this):

- **Dragging the rider who steers is dragging the mount.** Token Mounting hands the drag to the mount, so the range, the route and the cost you see are the mount's own: its speed, what it has left this turn, a route planned for a token of its size.
- **A mount moves on its rider's turn.** Foundry keeps a history of a turn's movement only for tokens that are in the combat, and a mount usually is not: its rider is. So a mount carrying someone who is in a combat keeps its history as though it were in it too. The range shrinks by what the mount has already moved this turn, the ruler carries on counting from it, the turn's trail is drawn, and it is wiped when a turn starts, as a combatant's is.
- **A passenger gets no range.** They go nowhere until they dismount, so their drag is left to Foundry's own ruler.
- **Riders rise and fall with the mount.** When the mount hops, whoever is on it goes up with it. Only the mount makes footsteps, and they are the mount's: hoofbeats under a rider on a horse, power armor under someone in a suit of it.
- **Being carried leaves no trail.** A rider's trail shows only what it walked itself.

With Token Mounting 0.5.0, which drags the rider as its own token, the range shown is still the mount's, but the route is planned for the rider's space.

On video, a rider and then two riders on a horse: [mounted-movement.mp4](docs/media/mounted-movement.mp4).

## With Phil's PF2e Action Colours

Use one or the other. [Phil's PF2e Action Colours](https://github.com/PhilsModules/phils-pf2e-action-colours) draws movement ranges by action, plans routes and asks about closed doors, and so does this module. They are not made to work together.

When both are active in a world, a GM is warned as the world loads. The warning stays until it is dismissed and comes back at the next load, until one of the two is disabled in Manage Modules. Players are not shown it.

## Requirements

- Foundry VTT v14
- [Scorpious187's Module Library](https://github.com/nscarpinatodev/scorpious187s-lib)

No libWrapper or socketlib needed.

## Install

In Foundry's setup screen, choose Add-on Modules, then Install Module, and paste this into Manifest URL:

```
https://github.com/nscarpinatodev/scorpious187s-token-movement/releases/latest/download/module.json
```

Foundry installs the Module Library with it.

## Speeds

The range overlay needs to know how fast a token is. Out of the box:

| System | Reads | Bands |
| --- | --- | --- |
| D&D 5e (`dnd5e`) | `system.attributes.movement.speeds.{action}` | move, dash |
| Pathfinder 2e (`pf2e`), Starfinder 2e (`sf2e`) | `system.movement.speeds.{action}` | 1, 2, 3 Strides, or as many as the creature has actions |
| Pathfinder 1e (`pf1`), 3.5e (`D35E`) | `system.attributes.speed.{action}.total` | move, dash |
| Starfinder 1e (`sfrpg`) | `system.attributes.speed.{action}.value` | move, dash |
| Level Up A5E (`a5e`) | `system.attributes.movement.{action}.distance` | move, dash |
| Savage Worlds (`swade`) | `system.pace` (in grid spaces) | move, dash |
| Fallout 2d20 (`fallout`) | nothing: one zone of 10 scene units for everyone | move (one zone), sprint (two) |

`{action}` is the token's current movement action (walk, fly, swim…). If the token has no speed for that action, its walking speed is used. The dnd5e, pf2e, sf2e and D35E paths were checked against the installed systems; the others follow each system's published data model.

Fallout moves by zones, and nobody has a speed: a move takes anyone one zone and a sprint two. A zone is 10 of the scene's distance units, so its size on the map is whatever the scene's grid settings make it, with a grid or without. If your zones are another size, put it in **Fallback speed**. The system also works out an unofficial speed for gridded play, Agility plus Athletics in spaces; to use that, set **Speed data path** to `system.unofficalSpeed` (the spelling is the system's) and **Speed is measured in** to spaces.

For any other system, set **Speed data path** in the module settings, and **Speed is measured in** if the system counts in squares rather than feet or metres. **Fallback speed** covers tokens with no actor.

In combat, the range shrinks by what the token has already moved this turn, using core's movement history.

## Controls

- **Drag a token** to see its range. It clears when you drop or cancel.
- **M** (rebindable) pins or unpins the range of the selected token without dragging. A pinned range follows the token and redraws when walls, turns or settings change.
- **G** (GM only, hold, rebindable) brings every player's view along with the tokens you move.
- **J** (GM only, rebindable) teleports the selected tokens to the pointer. With **Shift**, off the grid.

![The three keybindings; the second and third are marked Gamemaster Only](docs/screenshots/07-keybindings.jpg)

## Colours

**Colour scheme** has three choices, per user.

**Suit the game system** (the default):

- Pathfinder 2e and Starfinder 2e get green, yellow and red for the first, second and third Stride, in either style.
- Every other system matches your Character HUD, as below.

![Pathfinder 2e: a 70 ft route crossing the green, yellow and red Strides, each stretch of it in a lighter shade of its Stride's colour](docs/screenshots/13-pf2e-stride-colours.jpg)

**Match my Character HUD** takes the colour from the device you wear and re-colours the moment you change device. The colours are read from the HUD at draw time, so new devices and looks need nothing from this module.

- In the **Tiles** style everything is a shade of one colour, the one the HUD gives the first band (the device's main colour): the bands, the lit route, the trail, the glow, and a trace of it in the dark tiles a route has cost. The nearest band is bold and each one further out is 20% darker and fainter.
- In the **Flat** style the nearest band uses the device's main colour, the second its accent and the third its warning colour.

**My own colours** uses the three colour pickers, one per band, in either style. They are also what you get if the HUD is not active.

![The same range with My own colours](docs/screenshots/03-range-own-colours.jpg)

## Settings

Per user: find a way round (pathfinding) on or off, ask to open doors, ask to Tumble Through, animation style (hop, glide, or Foundry default), lift height and zoom, step sounds on or off, their volume (they play on Foundry's Interface audio channel), which footsteps you hear (matched to each token, one armor class for everyone, or the original tap) and whether big creatures sound big, whether to show reachable spaces, range style (tiles or flat), range while dragging (suit the game system, follow the pointer, or stay where the token was picked up), animate the range, light up the route, colour scheme, band colours and opacity.

Per world: walk speed (how fast tokens travel, in spaces per second; Foundry's own is 6), power armor walk speed, custom step sound, your own recordings for power armor steps, speed data path and unit, fallback speed, range bands (for example `1, 2, 3`), conditions change the range, enemies block the way, subtract movement already used, only show in combat, and the largest range to draw.

![Settings: walk speed, step sounds and their volume](docs/screenshots/04-settings-animation.jpg)

Per token: Step sound and Flight sound, on the Identity tab of Token Configuration. Step sound says what that token's steps sound like when the actor has no armor to read, which is most monsters and NPCs, or that it walks on hooves when its name does not say so. Flight sound gives a token wingbeats or takes them away. Eight steps of each set, unarmored through heavy: [armor-steps.mp3](docs/media/armor-steps.mp3). And how size changes them, six steps each at ordinary size, Large, Huge and Gargantuan, first unarmored and then in heavy armor: [size-steps.mp3](docs/media/size-steps.mp3). Both on video, with tokens walking in Foundry: [step-sounds.mp4](docs/media/step-sounds.mp4).

![Token Configuration: Step sound and Flight sound](docs/screenshots/14-token-step-sound.jpg)

### Power armor

A suit of power armor has steps of its own, the clank and whirr of a walking machine, and it walks slower than everything else: 4 spaces a second where the walk speed is 6. A stride at a time, not a sound on every space. The recordings are robot steps by Lee Barkovich, used under CC-BY 3.0 and credited in `assets/sounds/CREDITS.md`.

- **A token named as power armor** has them: power armor (or armour), powered armor, power suit, power frame, exosuit, and Fallout's T-45, T-51, T-60, T-65, X-01 and X-02. That covers a suit standing as a token of its own for someone to climb into.
- **A character mounted on a Power Armor token** is heard as the suit. With Token Mounting, someone riding moves by what they ride, so it is the suit that walks and the suit that is heard.
- **In Fallout 2d20, a character wearing power armor** has them too: any equipped apparel of the power armor type, or a frame.
- **Anything else** can be given them in Token Configuration, where Step sound has a Power armor choice.
- **Its pace** is the world setting **Power armor walk speed**, in spaces a second. It is how fast the token crosses the map, not how far it can go; it is never faster than the walk speed, and 0 switches it off. A rider is carried at the pace of what carries it, so someone mounted on a suit moves at the suit's pace.
- **Your own recordings.** A world can use its own files for power armor steps: put them in a folder in your Foundry data and name it in **Power armor steps: your own recordings**. Every audio file in the folder is played in turn, a stride at a time, in place of the built-in steps. The files stay yours; they are not part of the module, so this is where recordings you may use at your own table but not pass on belong.

The recordings are of something Large, like the hooves, so "big creatures sound big" starts lowering them at Huge.

### Hooves and wings

What a creature is goes by its name, the token's or its actor's, because no game system says which creatures have hooves or wings. Names are matched as whole words: "Riding Horse" and "Warhorse" are horses, "Horseshoe Crab" is not.

- **Hooves:** horse, warhorse, steed, pony, mule, donkey, stallion, mare, destrier, pegasus, unicorn, nightmare, centaur, zebra, elk, stag, deer, moose, reindeer, ox, bison, aurochs. Their steps are one stride of a gallop, three hoofbeats, on every third space or so. It starts on a landing, so it keeps time with the token, and waits out its own length before it starts again, so the gallop keeps its pace whatever the walk speed.
- **Wings:** dragon, wyrmling, wyrm, drake, wyvern, griffon (griffin, gryphon), hippogriff, pegasus, roc, phoenix, eagle, hawk, falcon, owl, raven, crow, vulture, bird, bat, harpy, manticore, chimera, peryton, gargoyle, sphinx, couatl, pteranodon, pterosaur, angel, deva. A wingbeat about once a second, and only while the token's movement action is Fly. A dragon walking makes its footsteps and no wing sound. A creature with no wings flies in silence, as before: a wizard under a Fly spell does not flap.

A creature the lists miss, or get wrong, is set in Token Configuration. Hoofbeats and wingbeats are recordings of something Large already, so "big creatures sound big" leaves a Large horse as recorded and starts lowering them at Huge.

On video, in Foundry: a ridden horse, then a dragon walking and flying: [hooves-and-wings.mp4](docs/media/hooves-and-wings.mp4).

![Settings: colours](docs/screenshots/05-settings-colours.jpg)

![Settings: speed and range rules](docs/screenshots/06-settings-rules.jpg)

## For module and system authors

```js
// Replace the bands for a token. Distances are in scene units.
Hooks.on('scorpious187s-token-movement.getMovementRanges', (tokenDocument, action, ranges) => {
  if (tokenDocument.actor?.statuses.has('grappled')) ranges.push({ distance: 5, color: 0xff0000 });
});

// Say what a token's steps sound like: 'unarmored', 'light', 'medium' or 'heavy'.
Hooks.on('scorpious187s-token-movement.getArmorClass', (tokenDocument, result) => {
  if (tokenDocument.actor?.type === 'vehicle') result.armor = 'heavy';
});

// Fired on every client each time an animated token lands on a space. `sound` is what the
// landing sounds like, {src, size, kind}, or null when it has no sound of its own: a token
// that glides, or a space in the middle of a horse's stride.
Hooks.on('scorpious187s-token-movement.step', (token, index, sound) => {});

const api = game.modules.get('scorpious187s-token-movement').api;
api.getSpeed(token, 'walk');          // scene units, 0 if unknown
api.getMovementRanges(token, 'walk'); // [{distance, color, alpha}]
api.getArmorClass(token);             // 'unarmored' | 'light' | 'medium' | 'heavy'
api.getStepClass(token);              // the same, or 'hooves' or 'power' (power armor)
api.hasWings(token);                  // whether it is heard flapping when it flies
api.getMovementSound(token, 'fly');   // {kind, sources, every, size} for an action, or null for silence
api.getStepSounds(token);             // the files this token's steps on foot are drawn from
api.getStepWeight(token);             // 'large' | 'huge' | 'gargantuan', or null for a step played as it is
api.pinRange(token);                  // or api.pinRange() to unpin
api.refreshRange();
api.rangeSnapshot();                  // what the overlay shows now, as plain data; null if nothing
api.trailSnapshot(token);             // the trail drawn for a token: steps, how many walked; null if none
await api.teleportTokens(tokens, { x, y });  // GM only: put tokens down round a point; add { snap: false } to land off the grid
```

Flying, swimming, burrowing and driving glide rather than hop and make no footsteps; flying is where wings are heard. Teleports and unmeasured movement (a rider carried by its mount, a displacement) get no arc and no footsteps of their own, and a movement action marked as not visualized leaves no trail.

## Not yet

- On a scene with no grid, difficult terrain is not counted in the range, and routes and trails are drawn by core's ruler (see Without a grid).
- Armor is read from the actor only in D&D 5e, Pathfinder 2e, Starfinder 2e and Fallout 2d20. In other systems, and for creatures with no armor item, a token is unarmored until you set its step sound in Token Configuration.
- Pathfinding is planned on the flat: a leg that changes elevation is left as core's straight line.- Other players do not see your overlay, only core's ruler.
- A route another player is still planning is drawn by core's ruler in every style. Once their token walks, its trail is drawn here like any other.
- No drop shadow under a lifted token.

## Development

```
node tools/check.mjs        # manifest, strings, and the range search against Foundry's own grid maths
node tools/gen-sounds.mjs   # regenerate the classic tap (synthesised, no third-party audio)
node tools/build-step-sounds.mjs <packs>   # rebuild the armor steps from the unpacked source packs; needs ffmpeg
node tools/build-creature-sounds.mjs <grass.mp3> <wings_flap_large.flac>   # rebuild the hooves and wings; needs ffmpeg
```

`check.mjs` imports the real grid classes from a local Foundry v14 install when it finds one and compares every space within range against `grid.measurePath`, for each diagonal rule and each hex layout.

Releases are cut by pushing a `v*` tag; the workflow stamps `module.json` from the tag and publishes `module.json` and `module.zip`.
