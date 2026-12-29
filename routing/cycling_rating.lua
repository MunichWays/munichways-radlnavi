-- MunichWays Universalformel (#57): one rating per way for map tiles and,
-- optionally, routing. Pure Lua: reads tags only through
-- way:get_value_by_key(key), so OSRM, the tile build and the Python tests
-- (lupa) run the same code. Keep routing/tests/cycling-rating-cases.json green.
-- The description for everyone, frontend/public/formel/index.html (RadlNavi
-- /formel/), and the explanation in frontend/src/ratingReason.ts follow these
-- rules: keep them in step.
--
-- Result: {rating = -2 | -1 | 1 | 2 | nil, source = 'munichways' | 'formel' | nil,
--          branch = string, reason = string}
-- rating -2 black, -1 red, 1 yellow, 2 green; nil = no colour.
--
-- Version 2 (05.12.2026, Thomas' uMap review, checked against class:bicycle
-- in Munich): base value by way type, then steps up or down. Version 3
-- (06.12.2026, Thomas): one rule for the surface quality of every way, see
-- Steps; tracktype as OSM defines it. Version 4 (29.12.2026, Thomas):
-- crossings are no longer green. A step moves one
-- colour on the scale black, red, yellow, green (there is no 0); the steps add
-- up and the result stays within black..green. The reason lists the base and
-- every step.
--
-- Base value
--   path without motor traffic (cycleway, path, track; footway, pedestrian,
--   bridleway with bicycle permission)                              green
--   crossing (footway/cycleway/path=crossing): it crosses a street
--   or railway                                                      yellow
--   crossing of a main road (trunk..tertiary)                       red
--   sidepath beside a main road (trunk..tertiary)                   red
--   sidepath beside a minor street (residential, unclassified, road) yellow
--   minor street (residential, unclassified, living_street, road, service) yellow
--   minor street closed to motor vehicles                           green
--   main road with own cycling space (lane, track)                  red
--   main road without own cycling space or with an advisory lane    black
-- Steps
--   surface quality, from the first of these that is mapped:
--     smoothness  excellent +1 (cycle paths only), good 0, intermediate -1,
--                 bad -2, very_bad or worse -3
--     tracktype   grade1 0, grade2 -1, grade3 and grade4 -2, grade5 -3
--                 (a track: green, yellow, red, black)
--     surface     cobblestone and unpaved surfaces -1, others 0
--     none of them on a track -1 (yellow)
--   width of the cycling space (paths and cycle lanes/tracks):
--     one direction            < 1.0 m -1, >= 2.2 m +1
--     oneway=no, or the width of a path shared with pedestrians (the whole
--     path, also when segregated)  <= 2.2 m -1, >= 4.0 m +1
--   tram rails on the carriageway -1
--   minor street with maxspeed >= 50 and a bus route -1
-- A sidepath is never black (MunichWays rates 1 % of them black); 1.0-1.5 m
-- is the usual sidepath width and already part of its base value.
-- Main roads: the worse side counts, on oneways the better mapped side.
local M = {VERSION = '4'}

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
local MAIN_ROAD_OF = {
  trunk=true, trunk_link=true, primary=true, primary_link=true, secondary=true,
  secondary_link=true, tertiary=true, tertiary_link=true,
}
local MINOR_STREET_OF = {residential=true, unclassified=true, road=true, living_street=true}
local BICYCLE_ALLOWED = {yes=true, designated=true, permissive=true}
local NO_SERVICE = {driveway=true, parking_aisle=true}
local CAR_BANNED = {no=true}

local SMOOTHNESS_STEPS = {
  excellent=1, good=0, intermediate=-1, bad=-2,
  very_bad=-3, horrible=-3, very_horrible=-3,
}
local TRACKTYPE_STEPS = {grade1=0, grade2=-1, grade3=-2, grade4=-2, grade5=-3}
-- Only used without smoothness and tracktype. Cobblestone and unpaved surfaces are
-- downgraded; paving_stones, concrete:plates and compacted stay neutral.
-- fine_gravel, grass_paver, concrete:lanes and cobblestone:flattened are open
-- detail questions; current choice: fine_gravel neutral, the others downgraded.
local BAD_SURFACE = {
  sett=true, cobblestone=true, unhewn_cobblestone=true, ['cobblestone:flattened']=true,
  gravel=true, dirt=true, earth=true, ground=true, grass=true, sand=true, mud=true,
  pebblestone=true, woodchips=true, rock=true, unpaved=true, grass_paver=true,
  ['concrete:lanes']=true,
}
-- Own cycling space on the carriageway. share_busway is an open detail
-- question; current choice: own space.
local OWN_SPACE = {track=true, opposite_track=true, share_busway=true}
local LANE = {lane=true, opposite_lane=true}
local SIDEPATH_MARKERS = {sidewalk=true}
local ONEWAY = {yes=true, ['1']=true, ['-1']=true, ['true']=true}

local SCALE = {-2, -1, 1, 2}
local LEVEL = {[-2]=1, [-1]=2, [1]=3, [2]=4}

local function getter(way)
  return function(key)
    local v = way:get_value_by_key(key)
    if v == nil or v == '' then return nil end
    return v
  end
end

-- Move a rating by steps on the scale black, red, yellow, green.
local function shift(rating, steps)
  local i = LEVEL[rating] + steps
  if i < 1 then i = 1 elseif i > 4 then i = 4 end
  return SCALE[i]
end

local function result(rating, source, branch, reason)
  return {rating=rating, source=source, branch=branch, reason=reason}
end

-- class:bicycle (OSM rating level by the OSM community, -3..3) to the four colours.
function M.from_class_bicycle(value)
  local n = tonumber(value)
  if n == nil or n ~= math.floor(n) or n == 0 or n < -3 or n > 3 then return nil end
  if n <= -2 then return -2 end
  if n >= 2 then return 2 end
  return n
end

-- Build-time context of one way, found geometrically by rating_report.py:
-- 'M' sidepath beside a main road, 'm' sidepath beside a minor street,
-- 'T' tram rails on the carriageway, 'B' part of a bus route,
-- 'X' a crossing way that meets a main road.
function M.context_options(flags, options)
  options = options or {}
  if flags then
    if flags:find('M', 1, true) then
      options.sidepath = 'major'
    elseif flags:find('m', 1, true) then
      options.sidepath = 'minor'
    end
    options.tram = flags:find('T', 1, true) ~= nil
    options.bus_route = flags:find('B', 1, true) ~= nil
    options.crossing_main_road = flags:find('X', 1, true) ~= nil
  end
  return options
end

local function number(text)
  if text == nil then return nil end
  return tonumber((text:gsub(',', '.'):gsub('%s*m$', '')))
end

local function maxspeed(tag)
  local v = tag('maxspeed')
  if v == 'DE:urban' then return 50 end
  return tonumber(v and v:match('^%d+'))
end

-- Steps are collected as {label, steps} for the reason text; keep: also a
-- step of 0, so the reason names the tag the surface quality comes from.
local function add(steps, label, n, keep)
  if n ~= 0 or keep then steps[#steps + 1] = {label, n} end
end

-- Surface quality (version 3): smoothness, else tracktype, else surface; a
-- track without any of them -1. Unknown values count as not mapped, except
-- an unknown smoothness, which stays neutral as before.
local function surface_steps(highway, tag, cycle_path, steps)
  local smoothness = tag('cycleway:smoothness') or tag('smoothness')
  if smoothness then
    local n = SMOOTHNESS_STEPS[smoothness] or 0
    if n > 0 and not cycle_path then n = 0 end
    add(steps, 'smoothness=' .. smoothness, n, true)
    return
  end
  local tracktype = tag('tracktype')
  if TRACKTYPE_STEPS[tracktype] then
    add(steps, 'tracktype=' .. tracktype, TRACKTYPE_STEPS[tracktype], true)
    return
  end
  local surface = tag('cycleway:surface') or tag('surface')
  if surface then
    add(steps, 'surface=' .. surface, BAD_SURFACE[surface] and -1 or 0, true)
    return
  end
  if highway == 'track' then add(steps, 'track without surface details', -1) end
end

-- One direction: < 1.0 m -1, >= 2.2 m +1. Two-way or shared with
-- pedestrians: <= 2.2 m -1, >= 4.0 m +1.
local function width_step(width, one_direction)
  if one_direction then
    if width < 1.0 then return -1 end
    if width >= 2.2 then return 1 end
    return 0
  end
  if width <= 2.2 then return -1 end
  if width >= 4.0 then return 1 end
  return 0
end

local function shared_with_pedestrians(highway, tag)
  local foot = tag('foot')
  if foot == 'no' then return false end
  return highway ~= 'cycleway' or foot == 'yes' or foot == 'designated'
end

-- cycleway:width is the cycling part; width of a segregated or shared path
-- is the whole path, which pedestrians use too.
local function path_width_steps(highway, tag, steps)
  local cycling = number(tag('cycleway:width'))
  local width = cycling or number(tag('width'))
  if width == nil then return end
  local key = cycling and 'cycleway:width' or 'width'
  local two_way = (tag('oneway:bicycle') or tag('oneway')) == 'no'
  local whole_path = cycling == nil
    and (tag('segregated') == 'yes' or shared_with_pedestrians(highway, tag))
  add(steps, key .. '=' .. tag(key), width_step(width, not (two_way or whole_path)))
end

local function apply(base, steps)
  local total, parts = 0, {}
  for _, s in ipairs(steps) do
    total = total + s[2]
    parts[#parts + 1] = string.format('%s %+d', s[1], s[2])
  end
  return shift(base, total), table.concat(parts, ' | ')
end

-- floor: the lowest rating the steps may reach (sidepaths: red).
local function rated(branch, base, base_reason, steps, floor)
  local rating, trail = apply(base, steps)
  local reason = base_reason .. ' ' .. base
  if trail ~= '' then reason = reason .. ' | ' .. trail end
  if floor and rating < floor then
    rating = floor
    reason = reason .. ' | sidepath at least red'
  end
  return result(rating, 'formel', branch, reason)
end

-- Cycling space on one side of a main road: red with own space, else black;
-- its width moves it a step.
local function side_rating(tag, side)
  local kind = tag('cycleway:' .. side) or tag('cycleway:both') or tag('cycleway')
  local own = kind ~= nil and OWN_SPACE[kind] ~= nil
  if kind and LANE[kind] then
    local lane = tag('cycleway:' .. side .. ':lane') or tag('cycleway:both:lane')
      or tag('cycleway:lane')
    own = lane ~= 'advisory'
  end
  if not own then return -2 end
  local width = number(tag('cycleway:' .. side .. ':width')
    or tag('cycleway:both:width') or tag('cycleway:width'))
  if width then return shift(-1, width_step(width, true)) end
  return -1
end

local function is_separate(tag, side)
  return (tag('cycleway:' .. side) or tag('cycleway:both')) == 'separate'
end

-- options.ignore_class_bicycle: rate by formula only (comparison report).
-- options.sidepath = 'major' | 'minor': the caller found this way beside a
-- main road or a minor street (geometric detection; tags rarely say so).
-- options.tram: tram rails on this carriageway. options.bus_route: this way
-- is part of a bus route. options.crossing_main_road: this crossing way meets
-- a main road. See M.context_options.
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

  local steps = {}
  if NO_CAR[highway] or NEEDS_BICYCLE[highway] then
    if NEEDS_BICYCLE[highway] and not BICYCLE_ALLOWED[bicycle] then
      return result(nil, nil, 'excluded', highway .. ' without bicycle permission')
    end
    if tag('footway') == 'crossing' or tag('cycleway') == 'crossing' or tag('path') == 'crossing' then
      surface_steps(highway, tag, true, steps)
      if options.crossing_main_road then
        return rated('crossing', -1, 'crossing of main road', steps)
      end
      return rated('crossing', 1, 'crossing', steps)
    end
    local sidepath = options.sidepath
    if sidepath == nil then
      local footway = tag('footway') or tag('path')
      if tag('is_sidepath') == 'yes' or (footway and SIDEPATH_MARKERS[footway]) then
        sidepath = MINOR_STREET_OF[tag('is_sidepath:of')] and 'minor' or 'major'
      elseif MAIN_ROAD_OF[tag('is_sidepath:of')] then
        sidepath = 'major'
      elseif MINOR_STREET_OF[tag('is_sidepath:of')] then
        sidepath = 'minor'
      end
    end
    surface_steps(highway, tag, true, steps)
    path_width_steps(highway, tag, steps)
    if sidepath == 'major' then
      return rated('sidepath', -1, 'sidepath of main road', steps, -1)
    elseif sidepath == 'minor' then
      return rated('sidepath_minor', 1, 'sidepath of minor street', steps, -1)
    end
    return rated('no_car', 2, highway == 'track' and 'track' or 'path', steps)
  end

  if FEW_CAR[highway] then
    if highway == 'service' and NO_SERVICE[tag('service')] then
      return result(nil, nil, 'excluded', 'service=' .. tag('service'))
    end
    -- Fahrradstraße counts as its highway class; green only where motor
    -- vehicles are banned on the way itself (modal filters on nodes are
    -- outside a per-way rule).
    local base, base_reason = 1, highway
    if CAR_BANNED[tag('motor_vehicle')] or CAR_BANNED[tag('motorcar')]
      or (CAR_BANNED[tag('vehicle')] and BICYCLE_ALLOWED[bicycle]) then
      base, base_reason = 2, highway .. ' without motor vehicles'
    end
    surface_steps(highway, tag, false, steps)
    if options.tram then add(steps, 'tram rails', -1) end
    local speed = maxspeed(tag)
    if options.bus_route and speed and speed >= 50 then
      add(steps, 'maxspeed ' .. speed .. ' + bus route', -1)
    end
    return rated('few_car', base, base_reason, steps)
  end

  if not MANY_CAR[highway] then
    return result(nil, nil, 'excluded', 'highway=' .. highway)
  end
  if bicycle == 'use_sidepath' then
    return result(nil, nil, 'carriageway_with_sidepath', 'bicycle=use_sidepath')
  end
  local oneway = tag('oneway')
  local base, base_reason
  if ONEWAY[oneway] then
    -- One carriageway direction: the better of the mapped sides counts;
    -- without any cycleway tag there is no cycling space.
    local travel_side = oneway == '-1' and 'left' or 'right'
    if is_separate(tag, travel_side) then
      return result(nil, nil, 'carriageway_with_sidepath', 'cycleway:' .. travel_side .. '=separate')
    end
    base = side_rating(tag, travel_side)
    local other = travel_side == 'right' and 'left' or 'right'
    if tag('cycleway:' .. other) then base = math.max(base, side_rating(tag, other)) end
    base_reason = 'oneway main road'
  else
    if is_separate(tag, 'left') and is_separate(tag, 'right') then
      return result(nil, nil, 'carriageway_with_sidepath', 'cycleway separate on both sides')
    end
    -- The worse side counts; a separate side is judged on its own path.
    local left, right
    if not is_separate(tag, 'left') then left = side_rating(tag, 'left') end
    if not is_separate(tag, 'right') then right = side_rating(tag, 'right') end
    base = math.min(left or right, right or left)
    base_reason = 'main road, worse side'
  end
  surface_steps(highway, tag, false, steps)
  if options.tram then add(steps, 'tram rails', -1) end
  return rated('many_car', base, base_reason, steps)
end

return M
