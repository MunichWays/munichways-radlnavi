-- MunichWays Universalformel (#57): one rating per way for map tiles and,
-- optionally, routing. Pure Lua: reads tags only through
-- way:get_value_by_key(key), so OSRM, the tile build and the Python tests
-- (lupa) run the same code. Keep routing/tests/cycling-rating-cases.json green.
--
-- Result: {rating = -2 | -1 | 1 | 2 | nil, source = 'munichways' | 'formel' | nil,
--          branch = string, reason = string}
-- rating -2 black, -1 red, 1 yellow, 2 green; nil = no colour.
--
-- Formula (sheet "Universalformel", decisions of 04./05.12.2026):
--   no or few motor vehicles (highway_id 2 / 1): value = highway_id + smoothness_id
--   many motor vehicles (highway_id -1):         value = -1 + bicycle_id + width_id
--   rounded away from zero (Excel RUNDEN), so 0 never occurs.
local M = {VERSION = '1'}

local EXCLUDED_HIGHWAYS = {
  motorway=true, motorway_link=true, trunk=true, trunk_link=true, steps=true,
  construction=true, proposed=true, platform=true, raceway=true, corridor=true,
  elevator=true, escape=true, abandoned=true, bus_guideway=true, busway=true,
  rest_area=true, services=true, emergency_bay=true, via_ferrata=true,
}
local NO_CAR = {cycleway=true, track=true, path=true}
local NEEDS_BICYCLE = {footway=true, pedestrian=true, bridleway=true}
local FEW_CAR = {residential=true, unclassified=true, living_street=true, road=true, service=true}
local MANY_CAR = {
  primary=true, primary_link=true, secondary=true, secondary_link=true,
  tertiary=true, tertiary_link=true,
}
local BICYCLE_ALLOWED = {yes=true, designated=true, permissive=true}
local NO_SERVICE = {driveway=true, parking_aisle=true}
local CAR_BANNED = {no=true}

-- smoothness_id -1.5: intermediate or worse; impassable is excluded entirely.
local BAD_SMOOTHNESS = {
  intermediate=true, bad=true, very_bad=true, horrible=true, very_horrible=true,
}
-- Only used without smoothness. Cobblestone and unpaved surfaces are
-- downgraded; paving_stones, concrete:plates and compacted stay neutral.
-- fine_gravel, grass_paver, concrete:lanes and cobblestone:flattened are open
-- detail questions; current choice: fine_gravel neutral, the others downgraded.
local BAD_SURFACE = {
  sett=true, cobblestone=true, unhewn_cobblestone=true, ['cobblestone:flattened']=true,
  gravel=true, dirt=true, earth=true, ground=true, grass=true, sand=true, mud=true,
  pebblestone=true, woodchips=true, rock=true, unpaved=true, grass_paver=true,
  ['concrete:lanes']=true,
}
-- bicycle_id 0 for own cycling space on the carriageway. share_busway is an
-- open detail question; current choice: own space (0).
local OWN_SPACE = {track=true, opposite_track=true, share_busway=true}
local LANE = {lane=true, opposite_lane=true}
local SIDEPATH_MARKERS = {sidewalk=true}

local function getter(way)
  return function(key)
    local v = way:get_value_by_key(key)
    if v == nil or v == '' then return nil end
    return v
  end
end

local function round_away(v)
  if v > 0 then return math.floor(v + 0.5) end
  return -math.floor(-v + 0.5)
end

local function clamp(v)
  if v > 2 then return 2 end
  if v < -2 then return -2 end
  return v
end

local function result(rating, source, branch, reason)
  return {rating=rating, source=source, branch=branch, reason=reason}
end

-- class:bicycle (MunichWays rating, -3..3) to the four colours.
function M.from_class_bicycle(value)
  local n = tonumber(value)
  if n == nil or n ~= math.floor(n) or n == 0 or n < -3 or n > 3 then return nil end
  if n <= -2 then return -2 end
  if n >= 2 then return 2 end
  return n
end

local function number(text)
  if text == nil then return nil end
  local n = tonumber((text:gsub(',', '.'):gsub('%s*m$', '')))
  return n
end

-- Cycling space on one side of a main road: bicycle_id + width_id.
local function side_value(tag, side)
  local kind = tag('cycleway:' .. side) or tag('cycleway:both') or tag('cycleway')
  local bicycle_id = -1
  if kind and OWN_SPACE[kind] then
    bicycle_id = 0
  elseif kind and LANE[kind] then
    local lane = tag('cycleway:' .. side .. ':lane') or tag('cycleway:both:lane')
      or tag('cycleway:lane')
    if lane ~= 'advisory' then bicycle_id = 0 end
  end
  local width_id = 0
  if bicycle_id == 0 then
    local width = number(tag('cycleway:' .. side .. ':width')
      or tag('cycleway:both:width') or tag('cycleway:width'))
    if width and width > 2.2 then width_id = 1.5 end
  end
  return -1 + bicycle_id + width_id, kind
end

local function is_separate(tag, side)
  return (tag('cycleway:' .. side) or tag('cycleway:both')) == 'separate'
end

-- options.ignore_class_bicycle: rate by formula only (comparison report).
-- options.sidepath_of_major: the caller found this way running beside a main
-- road (geometric detection); tags alone rarely say so in Bavaria.
function M.rate(way, options)
  options = options or {}
  local tag = getter(way)
  local highway = tag('highway')
  if highway == nil then return result(nil, nil, 'excluded', 'no highway') end

  if not options.ignore_class_bicycle then
    local cb = tag('class:bicycle')
    if cb then
      local rating = M.from_class_bicycle(cb)
      if rating then return result(rating, 'munichways', 'munichways', 'class:bicycle=' .. cb) end
    end
  end

  local bicycle = tag('bicycle')
  if EXCLUDED_HIGHWAYS[highway] then return result(nil, nil, 'excluded', 'highway=' .. highway) end
  if bicycle == 'no' or bicycle == 'dismount' then
    return result(nil, nil, 'excluded', 'bicycle=' .. bicycle)
  end
  local access = tag('access')
  if (access == 'no' or access == 'private') and not BICYCLE_ALLOWED[bicycle] then
    return result(nil, nil, 'excluded', 'access=' .. access)
  end
  if tag('smoothness') == 'impassable' then
    return result(nil, nil, 'excluded', 'smoothness=impassable')
  end

  local footway = tag('footway') or tag('path')
  local sidepath = options.sidepath_of_major or tag('is_sidepath') == 'yes'
    or (footway and SIDEPATH_MARKERS[footway]) or false

  local highway_id
  if NO_CAR[highway] then
    highway_id = 2
  elseif NEEDS_BICYCLE[highway] then
    if not BICYCLE_ALLOWED[bicycle] then
      return result(nil, nil, 'excluded', highway .. ' without bicycle permission')
    end
    highway_id = 2
  elseif FEW_CAR[highway] then
    if highway == 'service' and NO_SERVICE[tag('service')] then
      return result(nil, nil, 'excluded', 'service=' .. tag('service'))
    end
    highway_id = 1
    -- Fahrradstraße counts as its highway class; green only where motor
    -- vehicles are banned on the way itself (modal filters on nodes are
    -- outside a per-way rule).
    if CAR_BANNED[tag('motor_vehicle')] or CAR_BANNED[tag('motorcar')]
      or (CAR_BANNED[tag('vehicle')] and BICYCLE_ALLOWED[bicycle]) then
      highway_id = 2
    end
  elseif MANY_CAR[highway] then
    highway_id = -1
  else
    return result(nil, nil, 'excluded', 'highway=' .. highway)
  end

  -- A sidepath is rated like its main road: many motor vehicles, own cycling
  -- space (bicycle_id 0) and the path's own width.
  if highway_id == 2 and sidepath then
    local width = number(tag('width'))
    local width_id = (width and width > 2.2) and 1.5 or 0
    return result(clamp(round_away(-1 + width_id)), 'formel', 'sidepath',
      width_id > 0 and 'sidepath wider than 2.20 m' or 'sidepath')
  end

  if highway_id == -1 then
    if bicycle == 'use_sidepath' then
      return result(nil, nil, 'carriageway_with_sidepath', 'bicycle=use_sidepath')
    end
    local oneway = tag('oneway')
    local value, reason
    if oneway == 'yes' or oneway == '1' or oneway == 'true' or oneway == '-1' then
      -- One carriageway direction: the better of the mapped sides counts;
      -- without any cycleway tag there is no cycling space.
      local travel_side = oneway == '-1' and 'left' or 'right'
      if is_separate(tag, travel_side) then
        return result(nil, nil, 'carriageway_with_sidepath', 'cycleway:' .. travel_side .. '=separate')
      end
      value = side_value(tag, travel_side)
      local other = travel_side == 'right' and 'left' or 'right'
      if tag('cycleway:' .. other) then
        value = math.max(value, (side_value(tag, other)))
      end
      reason = 'oneway main road'
    else
      if is_separate(tag, 'left') and is_separate(tag, 'right') then
        return result(nil, nil, 'carriageway_with_sidepath', 'cycleway separate on both sides')
      end
      -- The worse side counts; a separate side is judged on its own path.
      local left, right
      if not is_separate(tag, 'left') then left = side_value(tag, 'left') end
      if not is_separate(tag, 'right') then right = side_value(tag, 'right') end
      value = math.min(left or right, right or left)
      reason = 'main road, worse side'
    end
    return result(clamp(round_away(value)), 'formel', 'many_car', reason)
  end

  local smoothness = tag('smoothness')
  local smoothness_id = 0
  if smoothness then
    if BAD_SMOOTHNESS[smoothness] then smoothness_id = -1.5 end
  elseif BAD_SURFACE[tag('surface')] then
    smoothness_id = -1.5
  end
  local branch = highway_id == 2 and 'no_car' or 'few_car'
  local reason = smoothness_id < 0 and 'poor surface' or 'surface ok'
  return result(clamp(round_away(highway_id + smoothness_id)), 'formel', branch, reason)
end

return M
