# Recorded sound effects: sources and licences

The game's recorded sounds (`public/assets/audio/*.webm`, `sounds.json`) are cut, pitched, filtered, layered and
loudness-matched from the recordings below by `node tools/build_audio.mjs <downloads>` (the takes of each sound are in
`tools/audio_recipe.mjs`). The downloads themselves are not in the repository. Every recording listed here is used in
a shipped sound (the right-hand column names the sounds it is part of). 260 recordings in all.

## Licences

- **Kenney** (kenney.nl): *Impact Sounds* 1.0 and *RPG Audio*, by Kenney Vleugels. Creative Commons Zero (CC0 1.0):
  free for personal and commercial use, no credit required (credited here anyway). From each pack's License.txt.
- **BigSoundBank** (bigsoundbank.com), recordings by Joseph Sardin. CC0 1.0 Universal ("Use, including for commercial
  purposes", https://bigsoundbank.com/licenses.html).
- **Mixkit** (mixkit.co, Envato): the *Mixkit Sound Effects Free License* (https://mixkit.co/license/#sfxFree, read
  2026-11-03): free in commercial and non-commercial projects, video games named among them, as part of a larger End
  Product. Not to be redistributed on their own, as stock, in a tool or template, or with source files, nor claimed or
  registered as one's own. This game ships them only mixed into its own sound sprites, never as the original files.

## Kenney: Impact Sounds (https://kenney.nl/assets/impact-sounds), CC0

| File | Used in |
|---|---|
| footstep_concrete_000 | foot_stone |
| footstep_concrete_001 | foot_stone |
| footstep_concrete_002 | foot_stone |
| footstep_concrete_003 | foot_stone |
| footstep_concrete_004 | foot_stone |
| footstep_grass_000 | foot_grass |
| footstep_grass_001 | foot_grass |
| footstep_grass_002 | foot_grass |
| footstep_grass_003 | foot_grass |
| footstep_grass_004 | foot_grass |
| footstep_snow_000 | foot_snow |
| footstep_snow_001 | foot_snow, foot_sand, land_snow |
| footstep_snow_002 | foot_snow, land_snow |
| footstep_snow_003 | foot_snow, foot_sand, land_snow |
| footstep_snow_004 | foot_snow, foot_sand, land_snow |
| footstep_wood_000 | foot_wood |
| footstep_wood_001 | foot_wood |
| footstep_wood_002 | foot_wood |
| footstep_wood_003 | foot_wood |
| footstep_wood_004 | foot_wood |
| impactGlass_heavy_000 | shatter |
| impactGlass_heavy_002 | shatter |
| impactMetal_heavy_000 | shatter |
| impactMetal_heavy_003 | shatter |
| impactMetal_light_001 | ping |
| impactMetal_light_004 | ping |
| impactMining_000 | hit_stone |
| impactMining_001 | hit_stone, golem_hurt |
| impactMining_002 | hit_stone |
| impactMining_003 | hit_stone, golem_hurt |
| impactMining_004 | hit_stone |
| impactPlate_heavy_000 | block |
| impactPlate_heavy_001 | block |
| impactPlate_heavy_002 | block |
| impactSoft_heavy_000 | thump, slam |
| impactSoft_heavy_001 | thump |
| impactSoft_heavy_002 | thump, slam |
| impactSoft_heavy_003 | thump |
| impactSoft_heavy_004 | thump, slam |
| impactSoft_medium_000 | roll |
| impactSoft_medium_001 | land_snow |
| impactSoft_medium_002 | roll |
| impactSoft_medium_003 | land_snow |
| impactSoft_medium_004 | roll |
| impactWood_heavy_000 | hit_wood |
| impactWood_heavy_001 | hit_wood |
| impactWood_heavy_002 | hit_wood |
| impactWood_heavy_003 | hit_wood |

## Kenney: RPG Audio (https://kenney.nl/assets/rpg-audio), CC0

| File | Used in |
|---|---|
| beltHandle1 | draw_soft |
| beltHandle2 | saddle |
| chop | hit_wood |
| cloth1 | draw_soft, roll |
| cloth2 | roll, leap |
| cloth3 | guard, leap |
| cloth4 | guard, roll |
| clothBelt | draw_soft |
| creak1 | bow_draw, saddle |
| creak2 | saddle |
| creak3 | bow_draw, saddle |
| drawKnife1 | draw_blade, sheathe_blade |
| drawKnife3 | draw_blade, sheathe_blade |
| footstep00 | foot_dirt |
| footstep02 | foot_dirt |
| footstep04 | foot_dirt |
| footstep06 | foot_dirt |
| footstep08 | foot_dirt |
| handleSmallLeather | saddle |
| knifeSlice | arrow_flesh, hit_flesh |
| knifeSlice2 | hit_flesh |
| metalClick | sheathe_blade, guard |
| metalLatch | sheathe_blade |

## BigSoundBank, CC0 1.0

| Id | Title | Author | Source page | Used in |
|---|---|---|---|---|
| 0085 | Step on gravels | Joseph Sardin | [page](https://bigsoundbank.com/step-on-gravel-s0085.html) | foot_dirt |
| 0127 | Sword That Cuts | Joseph Sardin | [page](https://bigsoundbank.com/sword-that-cuts-s0127.html) | hit_flesh |
| 0128 | Sword Through the Air | Joseph Sardin | [page](https://bigsoundbank.com/sword-through-the-air-s0128.html) | swing_blade, swing_thrust, swing_dagger |
| 0129 | Sword | Joseph Sardin | [page](https://bigsoundbank.com/sword-s0129.html) | draw_blade, sheathe_blade |
| 0165 | Man Footsteps on the Wooden Floor | Joseph Sardin | [page](https://bigsoundbank.com/man-footsteps-on-the-wooden-floor-s0165.html) | foot_wood |
| 0280 | Bleating goat #2 | Joseph Sardin | [page](https://bigsoundbank.com/bleating-goat-2-s0280.html) | deer_hurt |
| 0284 | Neighing of a Horse #1 | Joseph Sardin | [page](https://bigsoundbank.com/neighing-of-a-horse-1-s0284.html) | horse_whinny |
| 0285 | Breath of a horse #1 | Joseph Sardin | [page](https://bigsoundbank.com/breath-of-a-horse-1-s0285.html) | horse_snort |
| 0286 | Breath of a horse #2 | Joseph Sardin | [page](https://bigsoundbank.com/breath-of-a-horse-2-s0286.html) | horse_snort |
| 0287 | Breath horse #3 | Joseph Sardin | [page](https://bigsoundbank.com/breath-horse-3-s0287.html) | horse_snort |
| 0444 | Punch #2 | Joseph Sardin | [page](https://bigsoundbank.com/punches-s0444.html) | hit_crit, hit_blunt |
| 0458 | Cries of bats | Joseph Sardin | [page](https://bigsoundbank.com/cries-of-bats-s0458.html) | bat_hurt, bat_death |
| 0459 | Mouse screams | Joseph Sardin | [page](https://bigsoundbank.com/mouse-screams-s0459.html) | critter_hurt, critter_death |
| 0486 | Grunts | Joseph Sardin | [page](https://bigsoundbank.com/grunts-s0486.html) | brute_hurt |
| 0496 | Horse steps on concrete | Joseph Sardin | [page](https://bigsoundbank.com/horse-steps-on-concrete-s0496.html) | hoof_hard_walk |
| 0548 | An arrow on a target | Joseph Sardin | [page](https://bigsoundbank.com/an-arrow-on-a-target-s0548.html) | arrow_stick |
| 0549 | Archery | Joseph Sardin | [page](https://bigsoundbank.com/archery-s0549.html) | bow_release |
| 0554 | Rope | Joseph Sardin | [page](https://bigsoundbank.com/rope-s0554.html) | bow_draw |
| 0572 | Whoosh #1 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-1-s0572.html) | swing_blade, swing_dagger |
| 0573 | Whoosh #2 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-2-s0573.html) | swing_heavy |
| 0606 | Step, Shoe on Stone Staircase | Joseph Sardin | [page](https://bigsoundbank.com/step-shoe-on-stone-staircase-s0606.html) | foot_stone |
| 0610 | Horse Trotting | Joseph Sardin | [page](https://bigsoundbank.com/horse-trotting-s0610.html) | hoof_soft_run |
| 0682 | Barking of a Spitz | Joseph Sardin | [page](https://bigsoundbank.com/barking-of-a-spitz-s0682.html) | canine_hurt |
| 0690 | Shoes in the Water | Joseph Sardin | [page](https://bigsoundbank.com/shoes-in-the-water-s0690.html) | foot_water |
| 0854 | Steps in the short grass | Joseph Sardin | [page](https://bigsoundbank.com/steps-in-the-short-grass-s0854.html) | foot_grass |
| 1022 | Fall of Stone | Joseph Sardin | [page](https://bigsoundbank.com/fall-of-stone-s1022.html) | slam, golem_death |
| 1212 | Little neighing call #1 | Joseph Sardin | [page](https://bigsoundbank.com/little-neighing-call-1-s1212.html) | horse_nicker |
| 1214 | Little neighing call #3 | Joseph Sardin | [page](https://bigsoundbank.com/little-neighing-call-3-s1214.html) | horse_nicker |
| 1216 | Little neighing call #5 | Joseph Sardin | [page](https://bigsoundbank.com/little-neighing-call-5-s1216.html) | horse_nicker |
| 1381 | Goat #2 | Joseph Sardin | [page](https://bigsoundbank.com/goat-2-s1381.html) | deer_death |
| 1408 | Bones cracking #2 | Joseph Sardin | [page](https://bigsoundbank.com/bones-cracking-2-s1408.html) | hit_crit |
| 1409 | Bones cracking #3 | Joseph Sardin | [page](https://bigsoundbank.com/bones-cracking-3-s1409.html) | hit_crit |
| 1529 | Splash, Small #1 | Joseph Sardin | [page](https://bigsoundbank.com/splash-small-1-s1529.html) | splash |
| 1530 | Splash, small #2 | Joseph Sardin | [page](https://bigsoundbank.com/splash-small-2-s1530.html) | splash |
| 1531 | Splash, small #3 | Joseph Sardin | [page](https://bigsoundbank.com/splash-small-3-s1531.html) | splash |
| 1534 | Splash, small #6 | Joseph Sardin | [page](https://bigsoundbank.com/splash-small-6-s1534.html) | splash |
| 1541 | Horse neighing #4 | Joseph Sardin | [page](https://bigsoundbank.com/horse-neighing-4-s1541.html) | horse_whinny |
| 1542 | Horse neighing #5 | Joseph Sardin | [page](https://bigsoundbank.com/horse-neighing-5-s1542.html) | horse_whinny |
| 1543 | Breath Horse #4 | Joseph Sardin | [page](https://bigsoundbank.com/breath-horse-4-s1543.html) | horse_snort |
| 1658 | Grumpy pig, with the mouth #1 | Joseph Sardin | [page](https://bigsoundbank.com/grumpy-pig-1-s1658.html) | boar_hurt, boar_death |
| 1659 | Grumpy Pig, with the Mouth #2 | Joseph Sardin | [page](https://bigsoundbank.com/grumpy-pig-2-s1659.html) | boar_hurt |
| 1795 | Whoosh #3 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-3-s1795.html) | swing_heavy |
| 1796 | Whoosh #4 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-4-s1796.html) | swing_heavy, leap |
| 1797 | Whoosh #5 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-5-s1797.html) | swing_blunt |
| 1798 | Whoosh #10 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-10-s1798.html) | swing_blunt |
| 1799 | Whoosh #6 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-6-s1799.html) | swing_blunt |
| 1800 | Whoosh #7 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-7-s1800.html) | swing_heavy |
| 1801 | Whoosh #8 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-8-s1801.html) | swing_heavy |
| 1802 | Whoosh #9 | Joseph Sardin | [page](https://bigsoundbank.com/whoosh-9-s1802.html) | swing_blunt |
| 1835 | Jumping on concrete #1 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-concrete-1-s1835.html) | land_stone |
| 1836 | Jumping on Concrete #2 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-concrete-2-s1836.html) | land_stone |
| 1837 | Jumping on dirt road #1 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-dirt-road-1-s1837.html) | land_dirt |
| 1838 | Jumping on dirt road #2 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-dirt-road-2-s1838.html) | land_dirt |
| 1839 | Jumping on Grass #1 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-grass-1-s1839.html) | land_grass |
| 1840 | Jumping on grass #2 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-grass-2-s1840.html) | land_grass |
| 1841 | Jumping on wooden pontoon #1 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-wooden-pontoon-1-s1841.html) | land_wood |
| 1842 | Jumping on wooden pontoon #2 | Joseph Sardin | [page](https://bigsoundbank.com/jumping-on-wooden-pontoon-2-s1842.html) | land_wood |
| 1845 | Walk on Pontoon | Joseph Sardin | [page](https://bigsoundbank.com/walk-on-pontoon-s1845.html) | foot_wood |
| 1850 | Horse gallop, tall grass | Joseph Sardin | [page](https://bigsoundbank.com/horse-gallop-tall-grass-s1850.html) | hoof_soft_run |
| 1854 | Horse Walking on a Path | Joseph Sardin | [page](https://bigsoundbank.com/horse-walking-on-a-path-s1854.html) | hoof_soft_walk |
| 1881 | Cat roar #1 | Joseph Sardin | [page](https://bigsoundbank.com/cat-roar-1-s1881.html) | feline_hurt |
| 1882 | Cat roar #2 | Joseph Sardin | [page](https://bigsoundbank.com/cat-roar-2-s1882.html) | feline_hurt |
| 1883 | Cat roar #3 | Joseph Sardin | [page](https://bigsoundbank.com/cat-roar-3-s1883.html) | feline_hurt |
| 2361 | Cry of Pain | Joseph Sardin | [page](https://bigsoundbank.com/cry-of-pain-s2361.html) | player_hurt |
| 2452 | Body Fall #1 | Joseph Sardin | [page](https://bigsoundbank.com/body-fall-1-s2452.html) | bodyfall |
| 2453 | Body Fall #2 | Joseph Sardin | [page](https://bigsoundbank.com/body-fall-2-s2453.html) | bodyfall |
| 2454 | Body fall #3 | Joseph Sardin | [page](https://bigsoundbank.com/body-fall-3-s2454.html) | bodyfall |
| 2455 | Body fall #4 | Joseph Sardin | [page](https://bigsoundbank.com/body-fall-4-s2455.html) | bodyfall |
| 2459 | Punch #4 | Joseph Sardin | [page](https://bigsoundbank.com/punch-4-s2459.html) | hit_blunt |
| 2463 | Punch #8 | Joseph Sardin | [page](https://bigsoundbank.com/punch-8-s2463.html) | hit_blunt |
| 2593 | Gore (pepper) #1 | Joseph Sardin | [page](https://bigsoundbank.com/gore-pepper-1-s2593.html) | hit_crit |
| 3461 | Carrion crow #1 | Joseph Sardin | [page](https://bigsoundbank.com/carrion-crow-1-s3461.html) | raptor_hurt |
| 3463 | Carrion Crow #3 | Joseph Sardin | [page](https://bigsoundbank.com/carrion-crow-3-s3463.html) | raptor_hurt |
| 3617 | Sika deer rut call #1 | Joseph Sardin | [page](https://bigsoundbank.com/sika-deer-rut-call-1-s3617.html) | deer_death |
| 3618 | Sika deer rut call #2 | Joseph Sardin | [page](https://bigsoundbank.com/sika-deer-rut-call-2-s3618.html) | deer_death |

## Mixkit, Mixkit Sound Effects Free License

| Id | Title | Author | Source page | Used in |
|---|---|---|---|---|
| 3 | Pig grunting | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/pig/) | boar_death |
| 5 | Wounded lion growling | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/lion/) | feline_death |
| 6 | Wild lion animal roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | feline_call |
| 12 | Wild beast roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | beast_call, golem_death |
| 13 | Aggressive beast roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | beast_hurt |
| 14 | Aggressive monster beast roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | beast_death |
| 53 | Angry and agitated dog growling | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/dog/) | canine_call |
| 54 | Medium size angry dog bark | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | canine_hurt |
| 59 | Giant dog aggressive growl | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | canine_call |
| 62 | Wild raven bird calling | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/bird/) | raptor_hurt |
| 70 | Big wild Eagle calling | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/eagle/) | raptor_death |
| 75 | Horse stallion snore | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | horse_snort |
| 76 | Intense horse stallion neigh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | horse_whinny |
| 77 | Horse fast gallop in the dirt | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | hoof_soft_run |
| 78 | Horse fast walking on dirt ground | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | hoof_soft_walk |
| 80 | Hard big horse snort | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | horse_snort |
| 81 | Horse trot on pavement street | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | hoof_hard_run |
| 82 | Horse trot on a concrete surface | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | hoof_hard_run |
| 83 | Horse fast gallop on a concrete surface | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | hoof_hard_run |
| 84 | Horse walking fast on concrete | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | hoof_hard_walk |
| 90 | Big wild cat slow moan | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | feline_death |
| 95 | Big wild lion growl | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/lion/) | feline_call |
| 99 | Excited monkey grunt | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/grunt/) | ape_hurt, ape_death |
| 104 | Little monkey screech | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monkey/) | ape_hurt |
| 105 | Monkey excited screech | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monkey/) | ape_hurt, ape_death |
| 309 | Angry dragon growl | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | beast_call |
| 315 | Farm pig short grunt | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/grunt/) | boar_hurt |
| 320 | Big pig grunt | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/grunt/) | boar_hurt |
| 385 | Falling into mud surface | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | bodyfall_soft |
| 390 | Falling on undergrowth | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | bodyfall_soft |
| 466 | Dog whimper sad | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/dog/) | canine_death |
| 468 | Dog whimper really sad | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/dog/) | canine_hurt, canine_death |
| 536 | Footsteps in a muddy puddle | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/footsteps/) | foot_water |
| 539 | Footsteps on the snow | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/footsteps/) | foot_snow |
| 540 | Footsteps through the wastelands | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/footsteps/) | foot_sand |
| 751 | Falling on tree leaves | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | bodyfall_soft |
| 753 | Heavy fall into mud | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | bodyfall_soft |
| 756 | Falling hit on gravel | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | land_dirt, bodyfall_soft |
| 1180 | Jump into the water | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/splash/) | splash_big |
| 1272 | Small stone avalanche | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | slam, golem_death |
| 1273 | Gravel stones small avalanche | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/falling/) | slam |
| 1274 | Crunchy road fast walking loop | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/footsteps/) | foot_dirt |
| 1277 | Hawk call squawk | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/bird/) | raptor_hurt, raptor_death |
| 1311 | Water splash | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/splash/) | splash |
| 1461 | Short wind swoosh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/swoosh/) | swing_thrust, leap |
| 1478 | Karate hit whoosh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/swoosh/) | swing_thrust |
| 1485 | Metal hit woosh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | swing_dagger |
| 1487 | Dagger woosh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/swoosh/) | swing_thrust, swing_dagger |
| 1491 | Arrow whoosh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/arrow/) | arrow_fly |
| 1506 | Sword blade swish | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | swing_blade |
| 1744 | Cow moo | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/animals/) | bovine_death |
| 1747 | Cow single moo | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/cow/) | bovine_hurt, bovine_death |
| 1748 | Cow dry moo | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/cow/) | bovine_hurt |
| 1752 | Cow sick moo | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/cow/) | bovine_hurt |
| 1760 | Goat single baa | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/goat/) | deer_hurt |
| 1762 | Stallion horse neigh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/horse/) | horse_whinny |
| 1763 | Farm goat baa | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/goat/) | deer_hurt |
| 1921 | Walking on grass | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/footsteps/) | foot_grass |
| 1957 | Wild creature growl | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | reptile_hurt |
| 1960 | Monster dying in pain | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | reptile_death |
| 1963 | Angry monster scream | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | beast_call |
| 1964 | Monster hiss | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/hiss/) | reptile_hurt |
| 1966 | Monster growl | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | beast_hurt, golem_hurt |
| 1972 | Giant monster roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | beast_death |
| 1976 | Dinosaur monster roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/dinosaur/) | beast_death |
| 1977 | Fantasy monster grunt | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/grunt/) | brute_hurt, brute_death |
| 2048 | Air whistle punch | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/punch/) | swing_blunt |
| 2054 | Boxer punch exhaling | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/punch/) | player_effort |
| 2055 | Boxer getting hit | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | player_hurt |
| 2057 | Blow breaking the air | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/punch/) | swing_blunt |
| 2143 | Hard and quick punch | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | hit_blunt |
| 2144 | Fast blow | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/punch/) | hit_crit |
| 2160 | Metallic sword strike | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | parry |
| 2161 | Air in a hit | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/punch/) | swing_thrust |
| 2168 | Sword cutting and killing | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | hit_flesh |
| 2169 | Fight with wooden weapons | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | hit_wood |
| 2170 | Effort man voice | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/man/) | player_effort |
| 2171 | Fighting man's voice | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | fighter_hurt |
| 2172 | Fighting man voice | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | fighter_hurt |
| 2173 | Fighting man voice of pain | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | fighter_hurt |
| 2174 | Voice from effort to punch | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | player_effort |
| 2175 | Battle man scream | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | fighter_death |
| 2197 | Man in pain | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | fighter_hurt |
| 2199 | Body cutting impact | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | hit_flesh |
| 2200 | Scream in pain | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | player_hurt, player_death |
| 2207 | Exclamation of pain from a zombie | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | reptile_death |
| 2208 | Creature cry of hurt | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | reptile_hurt, beast_hurt, golem_hurt |
| 2761 | Sword pierces armor | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/armor/) | hit_metal |
| 2762 | Sword blade attack in medieval battle | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | parry |
| 2763 | Sword slashes in battle | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | parry |
| 2764 | Fast sword hit in medieval battle | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/medieval/) | parry |
| 2765 | Sword strikes armor | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/armor/) | hit_metal |
| 2766 | Medieval metal sword blade | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | draw_blade |
| 2767 | Arrow whizz in battle | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/arrow/) | arrow_fly |
| 2768 | Human fighter pain scream | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | fighter_death |
| 2769 | Metal arrow hit | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/arrow/) | arrow_flesh |
| 2770 | Metal arrow fast hit | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/arrow/) | arrow_flesh |
| 2771 | Arrow shot through air | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/arrow/) | bow_release |
| 2775 | Hitting metal armor | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/armor/) | hit_metal |
| 2776 | Sword blade lashes chainmail armor | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/armor/) | hit_metal |
| 2781 | Nasty criature roar | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | brute_death, beast_hurt |
| 2788 | Sword cutting flesh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | hit_flesh |
| 2789 | Samurai Sword Impact | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | parry |
| 2790 | Sword cuts a chainmail | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | hit_metal |
| 2791 | Sword slides a body | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | hit_flesh |
| 2792 | Fast sword whoosh | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | swing_blade |
| 2794 | Heavy sword hit | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | hit_metal |
| 2795 | Heavy sword smashes metal | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/fight/) | block |
| 2796 | Sword gore slash hit | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | hit_flesh |
| 2797 | Sword hits heavy metal | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | hit_metal |
| 2799 | Metallic sword scrape | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/sword/) | draw_blade |
| 3014 | Hellhound monster growl dog wolf creature | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/wolf/) | canine_call |
| 3015 | Hellhound monster attack  dog wolf creature | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/dog/) | canine_hurt |
| 3168 | Enemy death voice | Mixkit (Envato) | [page](https://mixkit.co/free-sound-effects/monster/) | fighter_death |
