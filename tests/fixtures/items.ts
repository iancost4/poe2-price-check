// Textos de item no formato do Ctrl+C do PoE2 (escritos a partir do formato conhecido;
// confirme com itens reais no jogo — veja a seção de testes in-game do PR).
export const exaltedOrb = `Item Class: Stackable Currency
Rarity: Currency
Exalted Orb
--------
Stack Size: 5/20
--------
Augments a Rare item with a new random modifier
--------
Right click this item then left click a Rare item to apply it.
Shift click to unstack.
`;

export const divineOrbBig = `Item Class: Stackable Currency
Rarity: Currency
Divine Orb
--------
Stack Size: 1,234/5,000
--------
Randomises the numeric values of the random modifiers on an item
`;

export const ironRune = `Item Class: Socketable
Rarity: Currency
Iron Rune
--------
Requires: Level 5
--------
Martial Weapon: 20% increased Physical Damage
Armour: +10 to Armour
--------
Place into an empty Rune Socket of an item to apply its effect.
`;

export const soulCore = `Item Class: Socketable
Rarity: Currency
Soul Core of Tacati
--------
Stack Size: 1/10
--------
Martial Weapon: 25% chance to Poison on Hit
`;

export const omen = `Item Class: Stackable Currency
Rarity: Currency
Omen of Light
--------
Stack Size: 2/10
`;

export const uniqueIdentified = `Item Class: Body Armours
Rarity: Unique
Kaoru's Overcoat
Sleek Jacket
--------
Quality: +20% (augmented)
Evasion Rating: 400 (augmented)
--------
Requires: Level 56
--------
Item Level: 68
--------
+50 to maximum Life
`;

export const uniqueUnidentified = `Item Class: Body Armours
Rarity: Unique
Sleek Jacket
--------
Requires: Level 56
--------
Item Level: 68
--------
Unidentified
`;

export const skillGem = `Item Class: Skill Gems
Rarity: Gem
Fireball
--------
Fire, Projectile, Spell
Level: 14
--------
Launches a ball of fire.
`;

export const corruptedUnique = `${uniqueIdentified}--------
Corrupted
`;

export const rareItem = `Item Class: Body Armours
Rarity: Rare
Doom Shell
Sleek Jacket
--------
Item Level: 68
`;

export const magicItem = `Item Class: Rings
Rarity: Magic
Sapphire Ring of the Whale
--------
Item Level: 12
`;

export const windowsCrlf = exaltedOrb.replace(/\n/g, '\r\n');

export const rareRing = `Item Class: Rings
Rarity: Rare
Doom Loop
Sapphire Ring
--------
Requires: Level 20
--------
Item Level: 68
--------
+15% to Cold Resistance (implicit)
--------
+73 to maximum Life
+31% to Cold Resistance
+22% to Fire Resistance
Adds 5 to 9 Physical Damage to Attacks
5% increased Mystery Modifier
`;

export const magicRingNoBase = `Item Class: Rings
Rarity: Magic
Sturdy Sapphire Ring of the Whale
--------
Item Level: 12
--------
+40 to maximum Life
`;

// Formato do Waystone ESCRITO DE MEMÓRIA (sem Item Level; tier em "Waystone Tier"). Conferir com um item real.
export const waystoneRare = `Item Class: Waystones
Rarity: Rare
Desolate Passage
Waystone (Tier 15)
--------
Waystone Tier: 15
Revives Available: 2
--------
Monsters have +50% increased Pack Size
+40 to maximum Life
--------
Can be used in the Realmgate to unlock a new Map Area.
`;

export const waystoneNormal = `Item Class: Waystones
Rarity: Normal
Waystone (Tier 3)
--------
Waystone Tier: 3
`;
