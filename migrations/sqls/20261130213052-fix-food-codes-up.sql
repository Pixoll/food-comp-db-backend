update food
set code = 'CLA0011N'
where code = 'CLA0011K';

update food as f
    inner join food_group as fg on fg.id = f.group_id
    set f.code = concat('CL', fg.code, '0', cast(substring(f.code, 4, 4) as unsigned))
where f.code regexp '^CLA[0-9]{4}[A-Z]$';