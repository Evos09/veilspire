// The main story: "The Last Oath". Pure data; src/story/Story.js runs it.
// The player is a ronin, the last student of the Ember Dojo, sent to free the souls of the
// Shogun's ten bound generals (the Wardens) and climb the Waking Spire.

export const TITLE = { name: 'VEILSPIRE', sub: 'THE LAST OATH' };

export const PROLOGUE = [
  { h: 'Somnia', t: 'For three hundred years the land of Somnia was kept by the Shogun Kagetsura and his ten generals, the Oathsworn. They ruled from the Waking Spire, a keep so tall it was said to touch the dreaming sky.' },
  { h: 'The Binding', t: 'Kagetsura feared the end of all things. So on the night of the red moon he bound the souls of his ten generals into the great beasts of the land, that they might guard Somnia forever.' },
  { h: 'The Pale', t: 'The Binding went wrong. The generals forgot their names and became the Wardens. Colour began to drain from the world, and the people call it the Pale. The Shogun sealed himself in the Spire. The clans broke. Their samurai became ronin.' },
  { h: 'Twenty years later', t: 'You are the last student of the Ember Dojo in Emberhearth. Your master, Hayame, once taught the Shogun himself the way of the sword. Tonight she has sent for you.' },
];

// who each Warden used to be, and the memory released when their soul is freed
export const GENERALS = {
  grovekeeper_aurox: { name: 'General Mikuri Sōen', title: 'the Ox of the Plains', memory: 'I remember the ceremony. The Shogun did not hold the knife. A woman in grey did. Her hands were very steady.' },
  drowned_matriarch: { name: 'Admiral Nagisa Ohtori', title: 'Mother of the River Fleets', memory: 'My sailors called me mother. When the Pale came, the river forgot its course and so did I. Find the woman in grey, ronin. She still has my name.' },
  elder_thornwyrm: { name: 'General Ibuki Kanemori', title: 'Warden of the Amber Wood', memory: 'Kagetsura begged her to stop. I heard it through the thorns. "Hayame, it is enough. Let them go." She did not let us go.' },
  stormglass_roc: { name: 'General Sora Hisame', title: 'the Hawk of Glasswind', memory: 'From the sky I saw the Spire seal itself from within. The Shogun did not hide. He was locked in.' },
  pyrelord_vulkara: { name: 'Smith-General Kagari Enshō', title: 'Forgemaster of the Caldera', memory: 'I forged the binding knife. It was made to cut a soul from its name. Only its maker can unmake what it cut, or a blade forged from all ten of us.' },
  hoarfrost_colossus: { name: 'General Fuyuhiko Shiraga', title: 'the Frost Wall', memory: 'Hayame did not want to live forever. She wanted Somnia to. She thought a land with guardians who never die would never fade. She was wrong about that.' },
  sultan_scarabex: { name: 'Governor Rashan of Sahl', title: 'Keeper of the Southern Road', memory: 'The masked ronin of the Hollow Choir came to me in the Pale and said forgetting is mercy. Perhaps it is. But it should be chosen, not given.' },
  leviathan_moray: { name: 'Admiral Shiori Kaname', title: 'Lantern of the Coast', memory: 'Hayame came to the coast every year to light a lantern for us. She knew. Every year she knew, and every year she hoped you would come.' },
  unwound_automaton: { name: 'Engineer Tokiwa Rensuke', title: 'Clockmaker of the Ruins', memory: 'The Spire is a clock. The ten of us were its springs. With us freed, it will open for one hour at dusk. Go up, ronin. He is waiting.' },
  faceless_gardener: { name: 'Shogun Kagetsura', title: 'the Gardener Without a Face', memory: 'She took my face so no one would follow me. Tell my teacher I forgive her. Tell her the garden may finally rest.' },
};

// master Hayame's lines. {name} is replaced with the player's name.
export const HAYAME = {
  name: 'Master Hayame',
  intro: [
    'So you came, {name}. Good. Sit. No, stand. There is no time to sit any more.',
    'You have seen the grey creeping into the fields. The old ones call it the Pale. It is spreading faster this year.',
    'Ten great beasts guard this land. The Wardens. Once they were men and women, the Shogun\'s generals, and their souls are bound inside those bodies.',
    'Defeat a Warden and its soul goes free. Free all ten and the Pale will lift. The Waking Spire will open.',
    'Take these. Hinoko was my first katana. The nodachi hung above our shrine for forty years. Swing it with both hands or not at all.',
    'But first show me your blade is more than a stick. Cut down five of the creatures on the plains, then come back to me.',
  ],
  trial: ['Five creatures on the plains, {name}. Go on. The grass will not cut itself.'],
  trialDone: [
    'Hm. Your footwork is still sloppy, but your blade is honest.',
    'The first Warden is the Grovekeeper Aurox. It sleeps in the stone circle west of here, where the plains turn toward the Spire.',
    'Press M for your map. The red circles are the Warden arenas. Eat when you are hurt (R), roll away when it rears up (Q).',
    'Go. And {name}, whatever the freed souls tell you, come back and tell me. Everything.',
  ],
  during: ['Free the next Warden, {name}. They grow stronger the closer you get to the Spire. Do not rush.'],
  confession: [
    'So. They told you about the woman in grey.',
    'Yes. It was me. I held the knife. I thought a land guarded forever would never fade. I was a fool with a steady hand.',
    'Kagetsura tried to stop me, and I sealed him in his own Spire so no one would undo it.',
    'Go up, {name}. Free him. That is the last thing I will ever ask of you.',
  ],
  ending: [
    'You freed him. I felt it. The whole land breathed out at once.',
    'He forgave me? ... Then I suppose I must learn to forgive myself. That will take longer than twenty years.',
    'The Pale is lifting, but the land still remembers the wound. Keep your blade sharp, {name}. There will always be wanderers who need one.',
  ],
};

// order the Wardens are freed in the main quest (by strength)
export const WARDEN_ORDER = ['grovekeeper_aurox', 'drowned_matriarch', 'elder_thornwyrm', 'stormglass_roc', 'pyrelord_vulkara',
  'hoarfrost_colossus', 'sultan_scarabex', 'leviathan_moray', 'unwound_automaton', 'faceless_gardener'];
