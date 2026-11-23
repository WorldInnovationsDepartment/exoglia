with me as (
  select user_id as id from workout_entries group by 1 order by count(*) desc limit 1
),
ex as (
  select e.* from exercises e
  where e.owner_user_id = (select id from me)
     or e.id in (select exercise_id from workout_entries where user_id = (select id from me))
     or e.id in (select exercise_id from goals where user_id = (select id from me) and exercise_id is not null)
)
select json_build_object(
  'source', 'wetware',
  'exported_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'user_hash', (select left(md5(id), 8) from me),
  'exercises', (select coalesce(json_agg(json_build_object('id', id, 'private', owner_user_id is not null, 'name', name, 'name_key', name_key, 'modality', modality, 'tags', tags_json::json, 'created_at', created_at) order by id), '[]'::json) from ex),
  'workout_entries', (select coalesce(json_agg(json_build_object('id', id, 'entry_date', entry_date, 'exercise_id', exercise_id, 'exercise_name', exercise_name, 'duration_min', duration_min, 'reps', reps, 'weight_kg', weight_kg, 'height_cm', height_cm, 'distance_km', distance_km, 'created_at', created_at) order by id), '[]'::json) from workout_entries where user_id = (select id from me)),
  'goals', (select coalesce(json_agg(json_build_object('id', id, 'kind', kind, 'metric', metric, 'exercise_id', exercise_id, 'tag', tag, 'target_value', target_value, 'period_start', period_start, 'period_end', period_end, 'status', status, 'achieved_at', achieved_at, 'created_at', created_at) order by id), '[]'::json) from goals where user_id = (select id from me)),
  'body_weight_entries', (select coalesce(json_agg(json_build_object('id', id, 'weight_kg', weight_kg, 'recorded_at', to_char(recorded_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) order by id), '[]'::json) from body_weight_entries where user_id = (select id from me)),
  'diary_entries', (select coalesce(json_agg(json_build_object('id', id, 'entry_date', entry_date, 'meal_label', meal_label, 'description', description, 'quantity_g', quantity_g, 'kcal', kcal, 'protein_g', protein_g, 'fat_g', fat_g, 'carbs_g', carbs_g, 'source_type', source_type, 'food_id', food_id, 'source_plan_id', source_plan_id, 'source_day_index', source_day_index, 'source_meal_slot', source_meal_slot, 'created_at', created_at) order by id), '[]'::json) from diary_entries where user_id = (select id from me))
);
