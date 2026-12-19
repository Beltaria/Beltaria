// Fixed tables of the ore rules: the ten host block states, the Bukkit 1.8.8 materials and the
// pickaxe tiers. Pure data and lookups.
import { javaTrim, toText } from './values';

export type HostMaterial = 'DOUBLE_STEP' | 'DOUBLE_STONE_SLAB2' | 'LOG' | 'LOG_2';

/** A vanilla block state that 1.8 makes unobtainable and that an ore takes over. */
export interface Host {
  readonly id: string;
  readonly material: HostMaterial;
  readonly data: number;
  /** "id:data" of the block state. */
  readonly state: string;
  /** Vanilla block model the pack covers with the ore texture. */
  readonly model: string;
  /** French label, for screens. */
  readonly label: string;
  /** Log hosts: broken with an axe, flammable (the plugin refuses fire on them). */
  readonly wooden: boolean;
}

const host = (id: string, material: HostMaterial, data: number, state: string, model: string, label: string): Host =>
  Object.freeze({ id, material, data, state, model, label, wooden: material === 'LOG' || material === 'LOG_2' });

/** The ten hosts, in declaration order: four smooth double slabs (pickaxe), six bark logs (axe). */
export const HOSTS: readonly Host[] = Object.freeze([
  host('smooth_stone', 'DOUBLE_STEP', 8, '43:8', 'double_stone_top', 'double-dalle de pierre lisse'),
  host('smooth_sandstone', 'DOUBLE_STEP', 9, '43:9', 'sandstone_all', 'double-dalle de grès lisse'),
  host('smooth_quartz', 'DOUBLE_STEP', 15, '43:15', 'quartz_top', 'double-dalle de quartz lisse'),
  host('smooth_red_sandstone', 'DOUBLE_STONE_SLAB2', 8, '181:8', 'red_sandstone_all', 'double-dalle de grès rouge lisse'),
  host('oak_wood', 'LOG', 12, '17:12', 'oak_bark', 'bûche d\'écorce de chêne'),
  host('spruce_wood', 'LOG', 13, '17:13', 'spruce_bark', 'bûche d\'écorce de sapin'),
  host('birch_wood', 'LOG', 14, '17:14', 'birch_bark', 'bûche d\'écorce de bouleau'),
  host('jungle_wood', 'LOG', 15, '17:15', 'jungle_bark', 'bûche d\'écorce d\'acajou'),
  host('acacia_wood', 'LOG_2', 12, '162:12', 'acacia_bark', 'bûche d\'écorce d\'acacia'),
  host('dark_oak_wood', 'LOG_2', 13, '162:13', 'dark_oak_bark', 'bûche d\'écorce de chêne noir'),
]);

/** Host ids joined with ", ", as the loader lists them in its messages. */
export const HOST_NAMES = HOSTS.map((h) => h.id).join(', ');

/** Host by id: case-insensitive, Java-trimmed. Null when unknown. */
export function hostById(id: unknown): Host | null {
  if (id === null || id === undefined) return null;
  const k = javaTrim(toText(id)).toLowerCase();
  return HOSTS.find((h) => h.id === k) ?? null;
}

// ---------- Bukkit 1.8.8 materials: name, numeric id, block flag ("b" block, "i" item) ----------
const MATERIAL_TABLE = 'AIR:0:b STONE:1:b GRASS:2:b DIRT:3:b COBBLESTONE:4:b WOOD:5:b SAPLING:6:b BEDROCK:7:b WATER:8:b STATIONARY_WATER:9:b LAVA:10:b STATIONARY_LAVA:11:b SAND:12:b GRAVEL:13:b GOLD_ORE:14:b IRON_ORE:15:b COAL_ORE:16:b LOG:17:b LEAVES:18:b SPONGE:19:b GLASS:20:b LAPIS_ORE:21:b LAPIS_BLOCK:22:b DISPENSER:23:b SANDSTONE:24:b NOTE_BLOCK:25:b BED_BLOCK:26:b POWERED_RAIL:27:b DETECTOR_RAIL:28:b PISTON_STICKY_BASE:29:b WEB:30:b LONG_GRASS:31:b DEAD_BUSH:32:b PISTON_BASE:33:b PISTON_EXTENSION:34:b WOOL:35:b PISTON_MOVING_PIECE:36:b YELLOW_FLOWER:37:b RED_ROSE:38:b BROWN_MUSHROOM:39:b RED_MUSHROOM:40:b GOLD_BLOCK:41:b IRON_BLOCK:42:b DOUBLE_STEP:43:b STEP:44:b BRICK:45:b TNT:46:b BOOKSHELF:47:b MOSSY_COBBLESTONE:48:b OBSIDIAN:49:b TORCH:50:b FIRE:51:b MOB_SPAWNER:52:b WOOD_STAIRS:53:b CHEST:54:b REDSTONE_WIRE:55:b DIAMOND_ORE:56:b DIAMOND_BLOCK:57:b WORKBENCH:58:b CROPS:59:b SOIL:60:b FURNACE:61:b BURNING_FURNACE:62:b SIGN_POST:63:b WOODEN_DOOR:64:b LADDER:65:b RAILS:66:b COBBLESTONE_STAIRS:67:b WALL_SIGN:68:b LEVER:69:b STONE_PLATE:70:b IRON_DOOR_BLOCK:71:b WOOD_PLATE:72:b REDSTONE_ORE:73:b GLOWING_REDSTONE_ORE:74:b REDSTONE_TORCH_OFF:75:b REDSTONE_TORCH_ON:76:b STONE_BUTTON:77:b SNOW:78:b ICE:79:b SNOW_BLOCK:80:b CACTUS:81:b CLAY:82:b SUGAR_CANE_BLOCK:83:b JUKEBOX:84:b FENCE:85:b PUMPKIN:86:b NETHERRACK:87:b SOUL_SAND:88:b GLOWSTONE:89:b PORTAL:90:b JACK_O_LANTERN:91:b CAKE_BLOCK:92:b DIODE_BLOCK_OFF:93:b DIODE_BLOCK_ON:94:b STAINED_GLASS:95:b TRAP_DOOR:96:b MONSTER_EGGS:97:b SMOOTH_BRICK:98:b HUGE_MUSHROOM_1:99:b HUGE_MUSHROOM_2:100:b IRON_FENCE:101:b THIN_GLASS:102:b MELON_BLOCK:103:b PUMPKIN_STEM:104:b MELON_STEM:105:b VINE:106:b FENCE_GATE:107:b BRICK_STAIRS:108:b SMOOTH_STAIRS:109:b MYCEL:110:b WATER_LILY:111:b NETHER_BRICK:112:b NETHER_FENCE:113:b NETHER_BRICK_STAIRS:114:b NETHER_WARTS:115:b ENCHANTMENT_TABLE:116:b BREWING_STAND:117:b CAULDRON:118:b ENDER_PORTAL:119:b ENDER_PORTAL_FRAME:120:b ENDER_STONE:121:b DRAGON_EGG:122:b REDSTONE_LAMP_OFF:123:b REDSTONE_LAMP_ON:124:b WOOD_DOUBLE_STEP:125:b WOOD_STEP:126:b COCOA:127:b SANDSTONE_STAIRS:128:b EMERALD_ORE:129:b ENDER_CHEST:130:b TRIPWIRE_HOOK:131:b TRIPWIRE:132:b EMERALD_BLOCK:133:b SPRUCE_WOOD_STAIRS:134:b BIRCH_WOOD_STAIRS:135:b JUNGLE_WOOD_STAIRS:136:b COMMAND:137:b BEACON:138:b COBBLE_WALL:139:b FLOWER_POT:140:b CARROT:141:b POTATO:142:b WOOD_BUTTON:143:b SKULL:144:b ANVIL:145:b TRAPPED_CHEST:146:b GOLD_PLATE:147:b IRON_PLATE:148:b REDSTONE_COMPARATOR_OFF:149:b REDSTONE_COMPARATOR_ON:150:b DAYLIGHT_DETECTOR:151:b REDSTONE_BLOCK:152:b QUARTZ_ORE:153:b HOPPER:154:b QUARTZ_BLOCK:155:b QUARTZ_STAIRS:156:b ACTIVATOR_RAIL:157:b DROPPER:158:b STAINED_CLAY:159:b STAINED_GLASS_PANE:160:b LEAVES_2:161:b LOG_2:162:b ACACIA_STAIRS:163:b DARK_OAK_STAIRS:164:b SLIME_BLOCK:165:b BARRIER:166:b IRON_TRAPDOOR:167:b PRISMARINE:168:b SEA_LANTERN:169:b HAY_BLOCK:170:b CARPET:171:b HARD_CLAY:172:b COAL_BLOCK:173:b PACKED_ICE:174:b DOUBLE_PLANT:175:b STANDING_BANNER:176:b WALL_BANNER:177:b DAYLIGHT_DETECTOR_INVERTED:178:b RED_SANDSTONE:179:b RED_SANDSTONE_STAIRS:180:b DOUBLE_STONE_SLAB2:181:b STONE_SLAB2:182:b SPRUCE_FENCE_GATE:183:b BIRCH_FENCE_GATE:184:b JUNGLE_FENCE_GATE:185:b DARK_OAK_FENCE_GATE:186:b ACACIA_FENCE_GATE:187:b SPRUCE_FENCE:188:b BIRCH_FENCE:189:b JUNGLE_FENCE:190:b DARK_OAK_FENCE:191:b ACACIA_FENCE:192:b SPRUCE_DOOR:193:b BIRCH_DOOR:194:b JUNGLE_DOOR:195:b ACACIA_DOOR:196:b DARK_OAK_DOOR:197:b IRON_SPADE:256:i IRON_PICKAXE:257:i IRON_AXE:258:i FLINT_AND_STEEL:259:i APPLE:260:i BOW:261:i ARROW:262:i COAL:263:i DIAMOND:264:i IRON_INGOT:265:i GOLD_INGOT:266:i IRON_SWORD:267:i WOOD_SWORD:268:i WOOD_SPADE:269:i WOOD_PICKAXE:270:i WOOD_AXE:271:i STONE_SWORD:272:i STONE_SPADE:273:i STONE_PICKAXE:274:i STONE_AXE:275:i DIAMOND_SWORD:276:i DIAMOND_SPADE:277:i DIAMOND_PICKAXE:278:i DIAMOND_AXE:279:i STICK:280:i BOWL:281:i MUSHROOM_SOUP:282:i GOLD_SWORD:283:i GOLD_SPADE:284:i GOLD_PICKAXE:285:i GOLD_AXE:286:i STRING:287:i FEATHER:288:i SULPHUR:289:i WOOD_HOE:290:i STONE_HOE:291:i IRON_HOE:292:i DIAMOND_HOE:293:i GOLD_HOE:294:i SEEDS:295:i WHEAT:296:i BREAD:297:i LEATHER_HELMET:298:i LEATHER_CHESTPLATE:299:i LEATHER_LEGGINGS:300:i LEATHER_BOOTS:301:i CHAINMAIL_HELMET:302:i CHAINMAIL_CHESTPLATE:303:i CHAINMAIL_LEGGINGS:304:i CHAINMAIL_BOOTS:305:i IRON_HELMET:306:i IRON_CHESTPLATE:307:i IRON_LEGGINGS:308:i IRON_BOOTS:309:i DIAMOND_HELMET:310:i DIAMOND_CHESTPLATE:311:i DIAMOND_LEGGINGS:312:i DIAMOND_BOOTS:313:i GOLD_HELMET:314:i GOLD_CHESTPLATE:315:i GOLD_LEGGINGS:316:i GOLD_BOOTS:317:i FLINT:318:i PORK:319:i GRILLED_PORK:320:i PAINTING:321:i GOLDEN_APPLE:322:i SIGN:323:i WOOD_DOOR:324:i BUCKET:325:i WATER_BUCKET:326:i LAVA_BUCKET:327:i MINECART:328:i SADDLE:329:i IRON_DOOR:330:i REDSTONE:331:i SNOW_BALL:332:i BOAT:333:i LEATHER:334:i MILK_BUCKET:335:i CLAY_BRICK:336:i CLAY_BALL:337:i SUGAR_CANE:338:i PAPER:339:i BOOK:340:i SLIME_BALL:341:i STORAGE_MINECART:342:i POWERED_MINECART:343:i EGG:344:i COMPASS:345:i FISHING_ROD:346:i WATCH:347:i GLOWSTONE_DUST:348:i RAW_FISH:349:i COOKED_FISH:350:i INK_SACK:351:i BONE:352:i SUGAR:353:i CAKE:354:i BED:355:i DIODE:356:i COOKIE:357:i MAP:358:i SHEARS:359:i MELON:360:i PUMPKIN_SEEDS:361:i MELON_SEEDS:362:i RAW_BEEF:363:i COOKED_BEEF:364:i RAW_CHICKEN:365:i COOKED_CHICKEN:366:i ROTTEN_FLESH:367:i ENDER_PEARL:368:i BLAZE_ROD:369:i GHAST_TEAR:370:i GOLD_NUGGET:371:i NETHER_STALK:372:i POTION:373:i GLASS_BOTTLE:374:i SPIDER_EYE:375:i FERMENTED_SPIDER_EYE:376:i BLAZE_POWDER:377:i MAGMA_CREAM:378:i BREWING_STAND_ITEM:379:i CAULDRON_ITEM:380:i EYE_OF_ENDER:381:i SPECKLED_MELON:382:i MONSTER_EGG:383:i EXP_BOTTLE:384:i FIREBALL:385:i BOOK_AND_QUILL:386:i WRITTEN_BOOK:387:i EMERALD:388:i ITEM_FRAME:389:i FLOWER_POT_ITEM:390:i CARROT_ITEM:391:i POTATO_ITEM:392:i BAKED_POTATO:393:i POISONOUS_POTATO:394:i EMPTY_MAP:395:i GOLDEN_CARROT:396:i SKULL_ITEM:397:i CARROT_STICK:398:i NETHER_STAR:399:i PUMPKIN_PIE:400:i FIREWORK:401:i FIREWORK_CHARGE:402:i ENCHANTED_BOOK:403:i REDSTONE_COMPARATOR:404:i NETHER_BRICK_ITEM:405:i QUARTZ:406:i EXPLOSIVE_MINECART:407:i HOPPER_MINECART:408:i PRISMARINE_SHARD:409:i PRISMARINE_CRYSTALS:410:i RABBIT:411:i COOKED_RABBIT:412:i RABBIT_STEW:413:i RABBIT_FOOT:414:i RABBIT_HIDE:415:i ARMOR_STAND:416:i IRON_BARDING:417:i GOLD_BARDING:418:i DIAMOND_BARDING:419:i LEASH:420:i NAME_TAG:421:i COMMAND_MINECART:422:i MUTTON:423:i COOKED_MUTTON:424:i BANNER:425:i SPRUCE_DOOR_ITEM:427:i BIRCH_DOOR_ITEM:428:i JUNGLE_DOOR_ITEM:429:i ACACIA_DOOR_ITEM:430:i DARK_OAK_DOOR_ITEM:431:i GOLD_RECORD:2256:i GREEN_RECORD:2257:i RECORD_3:2258:i RECORD_4:2259:i RECORD_5:2260:i RECORD_6:2261:i RECORD_7:2262:i RECORD_8:2263:i RECORD_9:2264:i RECORD_10:2265:i RECORD_11:2266:i RECORD_12:2267:i';

export interface Material {
  readonly name: string;
  readonly id: number;
  /** Material.isBlock. */
  readonly block: boolean;
  /** Position in the enum: the order of enum sets and enum maps. */
  readonly ordinal: number;
}

const byName = new Map<string, Material>();
const byNumericId = new Map<number, Material>();
for (const t of MATERIAL_TABLE.split(' ')) {
  const [name = '', id = '', block = ''] = t.split(':');
  const m: Material = Object.freeze({ name, id: Number(id), block: block === 'b', ordinal: byName.size });
  byName.set(name, m);
  byNumericId.set(m.id, m);
}
/** Every material by name, in enum order. */
export const MATERIALS: ReadonlyMap<string, Material> = byName;

/**
 * Material.matchMaterial (Bukkit 1.8.8): a whole number is first read as a numeric id (32-bit
 * range), otherwise the name is upper-cased, whitespace runs become "_" and every char outside
 * [A-Za-z0-9_] is dropped.
 */
export function matchMaterial(name: unknown): Material | null {
  if (name === null || name === undefined) return null;
  const s = toText(name);
  if (/^[+-]?\d+$/.test(s)) {
    const n = Number(s);
    if (n >= -2147483648 && n <= 2147483647) {
      const found = n >= 0 ? byNumericId.get(n) : undefined;
      if (found) return found;
    }
  }
  // eslint-disable-next-line no-control-regex -- \x0B is one of Java's whitespace chars
  const filtered = s.toUpperCase().replace(/[ \t\n\x0B\f\r]+/g, '_').replace(/[^a-zA-Z_0-9]/g, '');
  return byName.get(filtered) ?? null;
}

/** Pickaxe tiers of the vanilla ladder; gold digs like wood. */
export const PICKAXE_TIERS: Readonly<Record<string, number>> = Object.freeze({ WOOD_PICKAXE: 0, GOLD_PICKAXE: 0, STONE_PICKAXE: 1, IRON_PICKAXE: 2, DIAMOND_PICKAXE: 3 });
const ordinalOf = (n: string): number => byName.get(n)?.ordinal ?? -1;
/** The pickaxes in enum order (the loader lists them that way). */
export const PICKAXES: readonly string[] = Object.freeze(Object.keys(PICKAXE_TIERS).sort((a, b) => ordinalOf(a) - ordinalOf(b)));
export const PICKAXE_NAMES = PICKAXES.join(', ');
export const isPickaxe = (name: string): boolean => hasPickaxe(name);
function hasPickaxe(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(PICKAXE_TIERS, name);
}
