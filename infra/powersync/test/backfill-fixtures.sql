DO $$ BEGIN
 IF current_database() <> 'lucidity_sync_migration_rehearsal' THEN RAISE EXCEPTION 'Wrong rehearsal database'; END IF;
 IF EXISTS(SELECT 1 FROM users) OR to_regclass('public.task_sync_tasks') IS NOT NULL THEN RAISE EXCEPTION 'Expected empty pre-projection baseline'; END IF;
END $$;
BEGIN;
CREATE TEMP TABLE fixture_users(n integer,id uuid);
INSERT INTO fixture_users SELECT n,gen_random_uuid() FROM generate_series(1,10)n;
INSERT INTO users(id,email,name,handle) SELECT id,'migration-'||n||'@staging.test','Migration User '||n,'migration_'||n FROM fixture_users;
CREATE TEMP TABLE fixture_projects(n integer,id uuid,owner_id uuid);
INSERT INTO fixture_projects SELECT g.n,gen_random_uuid(),u.id FROM generate_series(1,20)g(n) JOIN fixture_users u ON u.n=1+(g.n-1)%10;
INSERT INTO projects(id,user_id,name,key,description,visibility) SELECT id,owner_id,'Rehearsal Project '||n,'MP'||n,'Synthetic populated migration workload',CASE WHEN n%5=0 THEN 'public'::project_visibility ELSE 'shared'::project_visibility END FROM fixture_projects;
INSERT INTO project_members(id,project_id,user_id,access) SELECT gen_random_uuid(),p.id,u.id,CASE WHEN u.n%2=0 THEN 'view'::member_access ELSE 'edit'::member_access END FROM fixture_projects p CROSS JOIN fixture_users u WHERE u.id<>p.owner_id AND u.n<=6;
INSERT INTO milestones(id,user_id,project_id,name) SELECT gen_random_uuid(),p.owner_id,p.id,'Milestone '||g.n FROM fixture_projects p CROSS JOIN generate_series(1,5)g(n);
INSERT INTO tasks(id,user_id,project_id,title,description,priority,status,due_date,recurring_frequency,assignee_id)
 SELECT gen_random_uuid(),p.owner_id,p.id,'Migration task '||g.n,repeat('Representative synthetic task content. ',12),500,'pending',(current_date+14)::timestamp,CASE WHEN g.n%25=0 THEN 'daily' ELSE NULL END,u.id
 FROM generate_series(1,5000)g(n) JOIN fixture_projects p ON p.n=1+(g.n-1)%20 JOIN fixture_users u ON u.n=1+g.n%10;
COMMIT;
SELECT json_build_object('database',current_database(),'users',(SELECT count(*) FROM users),'projects',(SELECT count(*) FROM projects),'memberships',(SELECT count(*) FROM project_members),'milestones',(SELECT count(*) FROM milestones),'tasks',(SELECT count(*) FROM tasks),'occurrences',(SELECT count(*) FROM task_occurrences),'bytes',pg_database_size(current_database()));
