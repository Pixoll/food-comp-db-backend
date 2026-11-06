-- Los ID del Excel BDCA 2026 se arman como PAÍS & GRUPO & 0 & CORRELATIVO (por ejemplo CLD01), así que ya no
-- tienen siempre 8 caracteres. El código pasa a aceptar de 1 a 8.
create procedure temp_drop_food_code_length_check()
begin
    declare v_constraint varchar(64);

    select tc.constraint_name
    into v_constraint
    from information_schema.table_constraints     tc
        join information_schema.check_constraints cc
             on cc.constraint_schema = tc.constraint_schema
                 and cc.constraint_name = tc.constraint_name
    where tc.table_schema = database()
      and tc.table_name = 'food'
      and tc.constraint_type = 'CHECK'
      and cc.check_clause like '%length(`code`)%'
    limit 1;

    if v_constraint is not null then
        set @drop_sql = concat('alter table food drop check `', v_constraint, '`');
        prepare stmt from @drop_sql;
        execute stmt;
        deallocate prepare stmt;
    end if;
end;

call temp_drop_food_code_length_check();

drop procedure temp_drop_food_code_length_check;

alter table food
    modify column code varchar(8) not null,
    add constraint food_code_check check (code = upper(code) and char_length(code) between 1 and 8);
