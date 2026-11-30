update food as f
    inner join food_group as fg on fg.id = f.group_id
    set f.code = concat('CLA', lpad(cast(substring(f.code, 5) as unsigned), 4, '0'), fg.code)
where f.code regexp '^CL[A-HJ-NP-U]0[0-9]{1,4}$'
  and cast(substring(f.code, 5) as unsigned) <= 104;